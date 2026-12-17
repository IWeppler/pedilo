import { formatARS, type MerchantAlertTopic, merchantAlertTopic, OrderStatus } from "@pedilo/domain";
import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { forEachConcurrent } from "../../lib/for-each-concurrent";
import { groupBy } from "../../lib/group-by";
import { publishLive } from "../../lib/live-events";
import { getMerchantAccess } from "../merchants/service";
import { orders } from "../orders/schema";
import {
  adminPushSubscriptions,
  courierPushTokens,
  customerPushTokens,
  NotificationAudience,
  NotificationKind,
  notificationOutbox,
  type NotificationOutboxRow,
  OutboxStatus,
  type PushPayload,
  type PushSubscriptionRow,
  pushSubscriptions,
} from "./schema";

/**
 * Avisos al comercio por Web Push (ADR 0009). Los hechos dejan un registro en la outbox dentro de
 * su transacción; `processOutbox` los envía después, con reintentos.
 */

// ---------------------------------------------------------------------------
// Envío (inyectable para tests)
// ---------------------------------------------------------------------------

export type PushResult = { ok: true } | { ok: false; gone: boolean; error: string };

export interface PushSender {
  send(subscription: Pick<PushSubscriptionRow, "endpoint" | "p256dh" | "auth">, payload: PushPayload): Promise<PushResult>;
}

/** Push a los celulares del cliente y de los repartidores (Expo Push, ADR 0020/0025). */
export interface ExpoPushSender {
  send(expoToken: string, payload: PushPayload): Promise<PushResult>;
}

// ---------------------------------------------------------------------------
// Encolar
// ---------------------------------------------------------------------------

/** Pedido nuevo → aviso al comercio. Llamar dentro de la transacción que crea el pedido. */
export async function enqueueOrderPlaced(
  tx: DbOrTx,
  order: {
    id: string;
    code: string;
    merchantId: string;
    customerName: string;
    /** Para la alerta al admin (ADR 0060). */
    merchantName?: string;
    fulfillmentType: "PICKUP" | "DELIVERY";
    totalMinor: number;
    scheduledFor?: Date | null;
    timezone?: string;
  },
): Promise<void> {
  const when = order.scheduledFor
    ? ` · Programado ${new Intl.DateTimeFormat("es-AR", {
        timeZone: order.timezone ?? "America/Argentina/Buenos_Aires",
        weekday: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(order.scheduledFor)}`
    : "";
  await tx.insert(notificationOutbox).values({
    kind: NotificationKind.ORDER_PLACED,
    merchantId: order.merchantId,
    orderId: order.id,
    payload: {
      title: `Pedido nuevo · ${order.code}`,
      body: `${order.customerName} · ${order.fulfillmentType === "PICKUP" ? "Retiro" : "Envío"} · ${formatARS(order.totalMinor)}${when}`,
      url: `/m/${order.merchantId}/orders`,
      tag: `order-${order.id}`,
    },
  });
  // Alerta al admin a los 3 minutos (ADR 0060). Se descarta al mandarse si el comercio ya lo vio.
  await tx.insert(notificationOutbox).values({
    kind: NotificationKind.ORDER_UNSEEN,
    audience: NotificationAudience.ADMIN,
    merchantId: order.merchantId,
    orderId: order.id,
    nextAttemptAt: new Date(Date.now() + UNSEEN_ALERT_MS),
    payload: {
      title: `Pedido sin ver · ${order.code}`,
      body: `${order.merchantName ?? "El comercio"} no lo vio en 3 minutos · ${formatARS(order.totalMinor)}. Llamalo.`,
      url: "/live",
      tag: `unseen-${order.id}`,
    },
  });
  await publishLive(tx, { topic: `merchant:${order.merchantId}`, event: { type: "orders", orderId: order.id } });
}

/** Pasado este tiempo sin que el comercio vea el pedido, se avisa al admin (ADR 0060). */
export const UNSEEN_ALERT_MS = 3 * 60 * 1000;

// ---------------------------------------------------------------------------
// Suscripciones del comercio
// ---------------------------------------------------------------------------

export interface SubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Registra (o actualiza) el navegador del usuario para recibir avisos de este comercio. */
export async function subscribe(db: Db, merchantId: string, userId: string, input: SubscriptionInput, userAgent: string | null) {
  await getMerchantAccess(db, merchantId, userId);
  await db
    .insert(pushSubscriptions)
    .values({ merchantId, userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { merchantId, userId, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent },
    });
}

/** Temas apagados en este dispositivo (ADR 0070). null = el dispositivo no está registrado en el comercio. */
export async function getMutedTopics(db: Db, merchantId: string, userId: string, endpoint: string): Promise<MerchantAlertTopic[] | null> {
  await getMerchantAccess(db, merchantId, userId);
  const [row] = await db
    .select({ mutedTopics: pushSubscriptions.mutedTopics })
    .from(pushSubscriptions)
    .where(and(eq(pushSubscriptions.merchantId, merchantId), eq(pushSubscriptions.endpoint, endpoint)));
  return row ? (row.mutedTopics as MerchantAlertTopic[]) : null;
}

/** Guarda qué temas no quiere recibir este dispositivo. false = no está registrado en el comercio. */
export async function setMutedTopics(db: Db, merchantId: string, userId: string, endpoint: string, muted: MerchantAlertTopic[]): Promise<boolean> {
  await getMerchantAccess(db, merchantId, userId);
  const rows = await db
    .update(pushSubscriptions)
    .set({ mutedTopics: [...new Set(muted)], updatedAt: new Date() })
    .where(and(eq(pushSubscriptions.merchantId, merchantId), eq(pushSubscriptions.endpoint, endpoint)))
    .returning({ id: pushSubscriptions.id });
  return rows.length > 0;
}

export async function unsubscribe(db: Db, merchantId: string, userId: string, endpoint: string) {
  await getMerchantAccess(db, merchantId, userId);
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.merchantId, merchantId), eq(pushSubscriptions.endpoint, endpoint)));
}

/** Registra (o actualiza) el navegador de un admin para recibir las alertas (ADR 0060). */
export async function subscribeAdmin(db: Db, userId: string, input: SubscriptionInput, userAgent: string | null) {
  await db
    .insert(adminPushSubscriptions)
    .values({ userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent })
    .onConflictDoUpdate({
      target: adminPushSubscriptions.endpoint,
      set: { userId, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent },
    });
}

export async function unsubscribeAdmin(db: Db, endpoint: string) {
  await db.delete(adminPushSubscriptions).where(eq(adminPushSubscriptions.endpoint, endpoint));
}

/** Aviso de prueba a los navegadores del admin. */
export async function enqueueAdminTest(db: Db) {
  await db.insert(notificationOutbox).values({
    kind: NotificationKind.TEST,
    audience: NotificationAudience.ADMIN,
    payload: { title: "Aviso de prueba", body: "Así te van a llegar las alertas de Voyya.", url: "/live", tag: "admin-test" },
  });
}

/** Aviso de prueba a los dispositivos del comercio (botón «Probar» del panel). */
/** Aviso genérico (reclamos, ADR 0020). Llamar dentro de la transacción del hecho. */
export async function enqueueNotification(
  tx: DbOrTx,
  n: {
    kind: NotificationKind;
    audience: NotificationAudience;
    merchantId: string;
    orderId: string;
    payload: PushPayload;
    /** Mandarlo recién a esta hora (por defecto, ya). */
    sendAt?: Date;
  },
): Promise<void> {
  const { sendAt, ...row } = n;
  await tx.insert(notificationOutbox).values({ ...row, ...(sendAt && { nextAttemptAt: sendAt }) });
  // Lo que merece un aviso también refresca en vivo a quien tiene la pantalla abierta (ADR 0059).
  // El chat avisa solo, y los avisos programados no son una novedad todavía.
  if (n.kind !== NotificationKind.CHAT_MESSAGE && !sendAt) {
    await publishLive(
      tx,
      n.audience === NotificationAudience.MERCHANT
        ? { topic: `merchant:${n.merchantId}`, event: { type: "orders", orderId: n.orderId } }
        : { topic: `order:${n.orderId}`, event: { type: "order", orderId: n.orderId } },
    );
  }
}

/**
 * Aviso a los navegadores del comercio sobre un envío, que puede no tener pedido (ADR 0067).
 * Reemplaza al aviso pendiente con el mismo tag. El tablero ya se refresca con el cambio del reparto.
 */
export async function enqueueMerchantDeliveryNotification(
  tx: DbOrTx,
  n: { kind: NotificationKind; merchantId: string; orderId: string | null; payload: PushPayload },
): Promise<void> {
  await skipPendingNotifications(tx, n.payload.tag, "Hay un aviso más nuevo");
  await tx.insert(notificationOutbox).values({ ...n, audience: NotificationAudience.MERCHANT });
}

/**
 * Oferta de reparto → aviso a cada repartidor que puede tomarla (ADR 0025). Quién puede tomarla lo
 * decide `deliveries`; acá solo se encola, una fila por repartidor, en la transacción de la oferta.
 */
export async function enqueueCourierNotifications(
  tx: DbOrTx,
  n: {
    kind: NotificationKind;
    merchantId: string;
    orderId: string | null;
    courierIds: string[];
    payload: PushPayload;
    /** Mandarlo recién a esta hora (por defecto, ya). */
    sendAt?: Date;
  },
): Promise<void> {
  if (n.courierIds.length === 0) return;
  if (n.kind !== NotificationKind.CHAT_MESSAGE && !n.sendAt) {
    const type = n.kind === NotificationKind.DELIVERY_OFFERED ? ("offers" as const) : ("deliveries" as const);
    await publishLive(tx, ...n.courierIds.map((id) => ({ topic: `courier:${id}` as const, event: { type } })));
  }
  await tx.insert(notificationOutbox).values(
    n.courierIds.map((courierId) => ({
      kind: n.kind,
      audience: NotificationAudience.COURIER,
      merchantId: n.merchantId,
      orderId: n.orderId,
      courierId,
      payload: n.payload,
      ...(n.sendAt && { nextAttemptAt: n.sendAt }),
    })),
  );
}

/**
 * Descarta los avisos todavía sin mandar con este tag (p. ej. la oferta ya la tomó alguien o
 * venció): un reintento tardío no tiene que despertar a nadie por algo que ya no está.
 */
export async function skipPendingNotifications(tx: DbOrTx, tag: string, reason: string): Promise<void> {
  await tx
    .update(notificationOutbox)
    .set({ status: OutboxStatus.SKIPPED, lastError: reason })
    .where(and(eq(notificationOutbox.status, OutboxStatus.PENDING), sql`${notificationOutbox.payload}->>'tag' = ${tag}`));
}

/**
 * Adelanta los avisos todavía sin mandar con este tag (p. ej. terminó antes la prioridad de los
 * repartidores del comercio, ADR 0052): salen en la próxima vuelta del worker.
 */
export async function releasePendingNotifications(tx: DbOrTx, tag: string, now = new Date()): Promise<void> {
  await tx
    .update(notificationOutbox)
    .set({ nextAttemptAt: now })
    .where(
      and(
        eq(notificationOutbox.status, OutboxStatus.PENDING),
        sql`${notificationOutbox.payload}->>'tag' = ${tag}`,
        gt(notificationOutbox.nextAttemptAt, now),
      ),
    );
}

/** El repartidor registra su celular (Expo Push). Si el token era de otro repartidor, pasa a ser suyo. */
export async function saveCourierPushToken(db: DbOrTx, courierId: string, expoToken: string): Promise<void> {
  await db
    .insert(courierPushTokens)
    .values({ courierId, expoToken })
    .onConflictDoUpdate({ target: courierPushTokens.expoToken, set: { courierId } });
}

/** Al cerrar sesión: este celular deja de recibir avisos del repartidor. */
/** El repartidor eliminó su cuenta: ningún celular recibe más avisos suyos. */
export async function forgetCourierPushTokens(tx: DbOrTx, courierId: string): Promise<void> {
  await tx.delete(courierPushTokens).where(eq(courierPushTokens.courierId, courierId));
}

export async function removeCourierPushToken(db: DbOrTx, courierId: string, expoToken: string): Promise<void> {
  await db.delete(courierPushTokens).where(and(eq(courierPushTokens.courierId, courierId), eq(courierPushTokens.expoToken, expoToken)));
}

/** El cliente registra su celular para recibir avisos de un pedido (Expo Push). Idempotente. */
export async function saveCustomerPushToken(db: DbOrTx, orderId: string, expoToken: string): Promise<void> {
  await db.insert(customerPushTokens).values({ orderId, expoToken }).onConflictDoNothing();
}

export async function enqueueTest(db: Db, merchantId: string, userId: string) {
  await getMerchantAccess(db, merchantId, userId);
  await db.insert(notificationOutbox).values({
    kind: NotificationKind.TEST,
    merchantId,
    payload: { title: "Voyya: aviso de prueba", body: "Así te vamos a avisar cuando entre un pedido.", url: `/m/${merchantId}/orders`, tag: "pedilo-test" },
  });
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

export const MAX_ATTEMPTS = 5;
/** Mientras se envía, la fila queda "tomada" este tiempo (si el proceso muere, se reintenta después). */
const LEASE_MS = 2 * 60 * 1000;
/** Avisos que se mandan a la vez. */
const SEND_CONCURRENCY = 10;
const backoffMs = (attempts: number) => Math.min(30_000 * 2 ** (attempts - 1), 15 * 60 * 1000);

/**
 * Procesa una tanda de avisos pendientes. Seguro con varias instancias: toma filas con SKIP LOCKED
 * y las "alquila" antes de hacer HTTP fuera de la transacción.
 * - Sin push configurado (sender null) o sin dispositivos → SKIPPED.
 * - Llegó a algún dispositivo → SENT. Suscripciones vencidas (404/410) se borran.
 * - Solo errores transitorios → reintento con espera creciente; tras MAX_ATTEMPTS → FAILED.
 */
export async function processOutbox(
  db: Db,
  sender: PushSender | null,
  now = new Date(),
  batchSize = 50,
  expoSender: ExpoPushSender | null = null,
): Promise<number> {
  const claimed: NotificationOutboxRow[] = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(notificationOutbox)
      .where(and(eq(notificationOutbox.status, OutboxStatus.PENDING), lte(notificationOutbox.nextAttemptAt, now)))
      .orderBy(asc(notificationOutbox.nextAttemptAt))
      .limit(batchSize)
      .for("update", { skipLocked: true });
    if (rows.length) {
      await tx
        .update(notificationOutbox)
        .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS), attempts: sql`${notificationOutbox.attempts} + 1` })
        .where(inArray(notificationOutbox.id, rows.map((r) => r.id)));
    }
    return rows;
  });

  const couriers = claimed.flatMap((r) => (r.audience === NotificationAudience.COURIER && r.courierId ? [r.courierId] : []));
  const courierTokens = groupBy(
    couriers.length ? await db.select().from(courierPushTokens).where(inArray(courierPushTokens.courierId, couriers)) : [],
    (t) => t.courierId,
  );
  const reachedCouriers: string[] = [];

  // De a varios a la vez: una oferta avisa a todos los repartidores y el último no puede esperar a que salgan los demás.
  await forEachConcurrent(claimed, SEND_CONCURRENCY, async (row) => {
    const attempts = row.attempts + 1;
    const audience = row.audience;
    const viaExpo = audience === NotificationAudience.CUSTOMER || audience === NotificationAudience.COURIER;
    if (row.payload.expiresAt && new Date(row.payload.expiresAt) <= now) {
      await finish(db, row.id, { status: OutboxStatus.SKIPPED, lastError: "Venció antes de mandarse" });
      return;
    }
    if (row.kind === NotificationKind.ORDER_UNSEEN && !(await stillUnseen(db, row.orderId!))) {
      await finish(db, row.id, { status: OutboxStatus.SKIPPED, lastError: "El comercio ya lo vio o el pedido avanzó" });
      return;
    }
    if (viaExpo ? !expoSender : !sender) {
      await finish(db, row.id, { status: OutboxStatus.SKIPPED, lastError: viaExpo ? "Expo Push no configurado" : "Web Push no configurado (VAPID)" });
      return;
    }

    // Destinos: navegadores del comercio, o celulares del cliente que sigue el pedido o del repartidor.
    const expoTargets = (tokens: Array<{ id: string; expoToken: string }>) =>
      tokens.map((t) => ({ id: t.id, send: () => expoSender!.send(t.expoToken, row.payload) }));
    const targets: Array<{ id: string; send: () => Promise<PushResult> }> =
      audience === NotificationAudience.CUSTOMER
        ? expoTargets(await db.select().from(customerPushTokens).where(eq(customerPushTokens.orderId, row.orderId!)))
        : audience === NotificationAudience.COURIER
          ? expoTargets(courierTokens.get(row.courierId!) ?? [])
          : audience === NotificationAudience.ADMIN
            ? (await db.select().from(adminPushSubscriptions)).map((s) => ({ id: s.id, send: () => sender!.send(s, row.payload) }))
            : (await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.merchantId, row.merchantId!)))
                // Cada dispositivo puede apagar temas (ADR 0070); la prueba llega siempre.
                .filter((s) => {
                  const topic = merchantAlertTopic(row.kind);
                  return topic === null || !s.mutedTopics.includes(topic);
                })
                .map((s) => ({ id: s.id, send: () => sender!.send(s, row.payload) }));
    if (targets.length === 0) {
      await finish(db, row.id, {
        status: OutboxStatus.SKIPPED,
        lastError:
          audience === NotificationAudience.CUSTOMER
            ? "El cliente no registró su celular"
            : audience === NotificationAudience.COURIER
              ? "El repartidor no registró su celular"
              : audience === NotificationAudience.ADMIN
                ? "Ningún admin activó los avisos"
                : "Ningún dispositivo del comercio recibe este aviso (sin registrar o con el tema apagado)",
      });
      return;
    }

    let delivered = 0;
    const gone: string[] = [];
    const errors: string[] = [];
    const results = await Promise.all(targets.map(async (target) => ({ target, result: await target.send() })));
    for (const { target, result } of results) {
      if (result.ok) {
        delivered++;
        if (audience === NotificationAudience.MERCHANT) {
          await db.update(pushSubscriptions).set({ lastSuccessAt: now }).where(eq(pushSubscriptions.id, target.id));
        } else if (audience === NotificationAudience.COURIER) {
          reachedCouriers.push(target.id);
        } else if (audience === NotificationAudience.ADMIN) {
          await db.update(adminPushSubscriptions).set({ lastSuccessAt: now }).where(eq(adminPushSubscriptions.id, target.id));
        }
      } else if (result.gone) gone.push(target.id);
      else errors.push(result.error);
    }
    if (gone.length) {
      if (audience === NotificationAudience.CUSTOMER) await db.delete(customerPushTokens).where(inArray(customerPushTokens.id, gone));
      else if (audience === NotificationAudience.COURIER) await db.delete(courierPushTokens).where(inArray(courierPushTokens.id, gone));
      else if (audience === NotificationAudience.ADMIN) await db.delete(adminPushSubscriptions).where(inArray(adminPushSubscriptions.id, gone));
      else await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
    }

    if (delivered > 0 || errors.length === 0) {
      await finish(db, row.id, {
        status: delivered > 0 ? OutboxStatus.SENT : OutboxStatus.SKIPPED,
        deliveredCount: delivered,
        sentAt: delivered > 0 ? now : null,
        lastError: errors[0] ?? (delivered === 0 ? "Todas las suscripciones estaban vencidas" : null),
      });
    } else if (attempts >= MAX_ATTEMPTS) {
      await finish(db, row.id, { status: OutboxStatus.FAILED, lastError: errors[0]! });
    } else {
      await db
        .update(notificationOutbox)
        .set({ nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)), lastError: errors[0]! })
        .where(eq(notificationOutbox.id, row.id));
    }
  });
  if (reachedCouriers.length) await db.update(courierPushTokens).set({ lastSuccessAt: now }).where(inArray(courierPushTokens.id, reachedCouriers));
  return claimed.length;
}

/**
 * La alerta al admin sale solo si el pedido sigue esperando al comercio y nadie lo vio: si lo vio,
 * lo aceptó, lo rechazó, venció o lo canceló el cliente, ya no hay nada que avisar.
 */
async function stillUnseen(db: Db, orderId: string): Promise<boolean> {
  const [order] = await db.select({ status: orders.status, acknowledgedAt: orders.acknowledgedAt }).from(orders).where(eq(orders.id, orderId));
  return order?.status === OrderStatus.PLACED && order.acknowledgedAt === null;
}

async function finish(
  db: Db,
  id: string,
  values: { status: OutboxStatus; lastError?: string | null; deliveredCount?: number; sentAt?: Date | null },
) {
  await db.update(notificationOutbox).set(values).where(eq(notificationOutbox.id, id));
}

/** Cuenta del cliente borrada: sus celulares dejan de recibir avisos de esos pedidos. */
export async function forgetCustomerPushTokens(tx: DbOrTx, orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return;
  await tx.delete(customerPushTokens).where(inArray(customerPushTokens.orderId, orderIds));
}
