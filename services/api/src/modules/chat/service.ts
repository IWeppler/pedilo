import { ChatRole, ChatThread, DeliveryStatus, hideContactData, isOrderFinal, OrderStatus } from "@pedilo/domain";
import { and, count, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { conflict, notFound } from "../../lib/errors";
import { publishLive } from "../../lib/live-events";
import { courierProfiles, deliveries } from "../deliveries/schema";
import { DELIVERIES_CHANNEL_ID } from "../deliveries/service";
import { getMerchantAccess } from "../merchants/service";
import { merchants } from "../merchants/schema";
import { enqueueCourierNotifications, enqueueNotification, skipPendingNotifications } from "../notifications/service";
import { orders } from "../orders/schema";
import { assertTrackingToken } from "../orders/service";
import { orderChatReads, orderMessages, type OrderMessageRow } from "./schema";

/** Con el repartidor se habla mientras el envío está en curso; después queda para leer. */
const COURIER_CHAT_OPEN: DeliveryStatus[] = [
  DeliveryStatus.ASSIGNED,
  DeliveryStatus.ARRIVING_PICKUP,
  DeliveryStatus.PICKED_UP,
  DeliveryStatus.ARRIVING_DROPOFF,
];
const COURIER_CHAT_VISIBLE: DeliveryStatus[] = [...COURIER_CHAT_OPEN, DeliveryStatus.DELIVERED, DeliveryStatus.DELIVERY_FAILED];
/** Una conversación larga no se manda entera: alcanza con lo último. */
const MAX_MESSAGES = 200;

export interface ChatMessageDto {
  id: string;
  from: ChatRole;
  mine: boolean;
  body: string;
  hidden: boolean;
  createdAt: string;
}

export interface ChatDto {
  thread: ChatThread;
  /** Se puede escribir. Cerrada: el pedido terminó (o el envío), queda para leer. */
  open: boolean;
  /** Con quién se habla: el comercio, el primer nombre del repartidor o del cliente. */
  counterpart: string;
  orderCode: string;
  messages: ChatMessageDto[];
}

/** Resumen para las listas: si se puede escribir y cuántos sin leer. */
export interface ChatSummary {
  open: boolean;
  unread: number;
}

interface Context {
  order: { id: string; code: string; status: OrderStatus; merchantId: string; customerName: string };
  merchantName: string;
  /** El repartidor del envío activo (o el último que entregó). */
  courier: { id: string; userId: string | null; name: string; deliveryId: string; deliveryStatus: DeliveryStatus } | null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

async function loadContext(db: DbOrTx, orderId: string): Promise<Context> {
  const [row] = await db
    .select({
      id: orders.id,
      code: orders.code,
      status: orders.status,
      merchantId: orders.merchantId,
      customerName: orders.customerName,
      merchantName: merchants.displayName,
    })
    .from(orders)
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .where(eq(orders.id, orderId));
  if (!row) throw notFound("Pedido");
  const [d] = await db
    .select({ id: deliveries.id, status: deliveries.status, courierId: courierProfiles.id, userId: courierProfiles.userId, name: courierProfiles.displayName })
    .from(deliveries)
    .innerJoin(courierProfiles, eq(courierProfiles.id, deliveries.courierId))
    .where(and(eq(deliveries.orderId, orderId), inArray(deliveries.status, COURIER_CHAT_VISIBLE)));
  const { merchantName, ...order } = row;
  return {
    order,
    merchantName,
    courier: d ? { id: d.courierId, userId: d.userId, name: firstName(d.name), deliveryId: d.id, deliveryStatus: d.status } : null,
  };
}

function isOpen(ctx: Context, thread: ChatThread): boolean {
  if (thread === ChatThread.MERCHANT) {
    return ctx.order.status !== OrderStatus.PENDING_PAYMENT && !isOrderFinal(ctx.order.status);
  }
  return ctx.courier !== null && COURIER_CHAT_OPEN.includes(ctx.courier.deliveryStatus);
}

/** Mensajes de una conversación: la del repartidor, solo con el repartidor de ahora. */
function threadWhere(ctx: Context, thread: ChatThread) {
  return and(
    eq(orderMessages.orderId, ctx.order.id),
    eq(orderMessages.thread, thread),
    thread === ChatThread.COURIER ? eq(orderMessages.courierId, ctx.courier!.id) : undefined,
  );
}

function assertThreadExists(ctx: Context, thread: ChatThread) {
  if (thread === ChatThread.COURIER && !ctx.courier) throw notFound("Conversación");
  if (thread === ChatThread.MERCHANT && ctx.order.status === OrderStatus.PENDING_PAYMENT) throw notFound("Conversación");
}

async function readThread(db: Db, ctx: Context, thread: ChatThread, reader: ChatRole, now: Date): Promise<ChatDto> {
  const rows = await db
    .select()
    .from(orderMessages)
    .where(threadWhere(ctx, thread))
    .orderBy(sql`${orderMessages.createdAt} desc`)
    .limit(MAX_MESSAGES);
  await db
    .insert(orderChatReads)
    .values({ orderId: ctx.order.id, thread, reader, readAt: now })
    .onConflictDoUpdate({ target: [orderChatReads.orderId, orderChatReads.thread, orderChatReads.reader], set: { readAt: now } });
  const counterpart =
    reader === ChatRole.CUSTOMER
      ? thread === ChatThread.MERCHANT
        ? ctx.merchantName
        : ctx.courier!.name
      : firstName(ctx.order.customerName);
  return {
    thread,
    open: isOpen(ctx, thread),
    counterpart,
    orderCode: ctx.order.code,
    messages: rows.reverse().map((m) => toDto(m, reader)),
  };
}

const toDto = (m: OrderMessageRow, reader: ChatRole): ChatMessageDto => ({
  id: m.id,
  from: m.sender,
  mine: m.sender === reader,
  body: m.body,
  hidden: m.hidden,
  createdAt: m.createdAt.toISOString(),
});

async function send(
  db: Db,
  ctx: Context,
  thread: ChatThread,
  sender: ChatRole,
  senderUserId: string | null,
  rawBody: string,
  now: Date,
): Promise<ChatDto> {
  if (!isOpen(ctx, thread)) {
    throw conflict(
      thread === ChatThread.COURIER ? "El envío ya terminó: la conversación quedó cerrada" : "El pedido ya terminó: la conversación quedó cerrada",
      { reason: "CHAT_CLOSED" },
    );
  }
  const { text, hidden, kinds } = hideContactData(rawBody.trim());
  await db.transaction(async (tx) => {
    const [{ pending } = { pending: 0 }] = await tx
      .select({ pending: count() })
      .from(orderMessages)
      .leftJoin(
        orderChatReads,
        and(eq(orderChatReads.orderId, orderMessages.orderId), eq(orderChatReads.thread, orderMessages.thread), ne(orderChatReads.reader, sender)),
      )
      .where(
        and(threadWhere(ctx, thread), eq(orderMessages.sender, sender), or(isNull(orderChatReads.readAt), gt(orderMessages.createdAt, orderChatReads.readAt))),
      );
    await tx.insert(orderMessages).values({
      orderId: ctx.order.id,
      thread,
      sender,
      courierId: thread === ChatThread.COURIER ? ctx.courier!.id : null,
      senderUserId,
      body: text,
      hidden,
      hiddenKinds: kinds,
      createdAt: now,
    });
    // Un aviso por tanda: si la otra parte todavía no leyó lo anterior, ya tiene uno.
    if (pending === 0) await notify(tx, ctx, thread, sender, text);
    // En vivo (ADR 0059): a las dos partes, también a otra pantalla abierta de quien escribe.
    const event = { type: "chat" as const, orderId: ctx.order.id, thread };
    await publishLive(
      tx,
      { topic: `order:${ctx.order.id}`, event },
      thread === ChatThread.MERCHANT
        ? { topic: `merchant:${ctx.order.merchantId}`, event }
        : { topic: `courier:${ctx.courier!.id}`, event: { ...event, deliveryId: ctx.courier!.deliveryId } },
    );
  });
  return readThread(db, ctx, thread, sender, now);
}

const chatTag = (orderId: string, thread: ChatThread) => `chat-${orderId}-${thread}`;
const preview = (text: string) => (text.length > 120 ? `${text.slice(0, 117)}…` : text);

async function notify(tx: DbOrTx, ctx: Context, thread: ChatThread, sender: ChatRole, text: string) {
  const tag = chatTag(ctx.order.id, thread);
  await skipPendingNotifications(tx, tag, "Hay un mensaje más nuevo");
  const base = { kind: "CHAT_MESSAGE" as const, merchantId: ctx.order.merchantId, orderId: ctx.order.id };
  if (sender !== ChatRole.CUSTOMER) {
    const from = sender === ChatRole.MERCHANT ? ctx.merchantName : ctx.courier!.name;
    await enqueueNotification(tx, {
      ...base,
      audience: "CUSTOMER",
      payload: { title: `${from} te escribió`, body: preview(text), url: `/chat/${ctx.order.id}?thread=${thread}`, tag },
    });
  } else if (thread === ChatThread.MERCHANT) {
    await enqueueNotification(tx, {
      ...base,
      audience: "MERCHANT",
      payload: {
        title: `Mensaje de ${firstName(ctx.order.customerName)} · ${ctx.order.code}`,
        body: preview(text),
        url: `/m/${ctx.order.merchantId}/orders?chat=${ctx.order.id}`,
        tag,
      },
    });
  } else {
    await enqueueCourierNotifications(tx, {
      ...base,
      courierIds: [ctx.courier!.id],
      payload: {
        title: `Mensaje de ${firstName(ctx.order.customerName)} · ${ctx.order.code}`,
        body: preview(text),
        url: `/chat/${ctx.courier!.deliveryId}`,
        tag,
        channelId: DELIVERIES_CHANNEL_ID,
      },
    });
  }
}

// ---------------------------------------------------------------------------
// Cliente (con el token de seguimiento del pedido)
// ---------------------------------------------------------------------------

async function customerContext(db: Db, orderId: string, token: string | undefined, secret: string, thread: ChatThread) {
  assertTrackingToken(secret, orderId, token);
  const ctx = await loadContext(db, orderId);
  assertThreadExists(ctx, thread);
  return ctx;
}

export async function getCustomerChat(db: Db, orderId: string, token: string | undefined, secret: string, thread: ChatThread, now = new Date()) {
  return readThread(db, await customerContext(db, orderId, token, secret, thread), thread, ChatRole.CUSTOMER, now);
}

export async function sendCustomerMessage(
  db: Db,
  orderId: string,
  token: string | undefined,
  secret: string,
  thread: ChatThread,
  body: string,
  now = new Date(),
) {
  return send(db, await customerContext(db, orderId, token, secret, thread), thread, ChatRole.CUSTOMER, null, body, now);
}

/** Para el seguimiento: las dos conversaciones del cliente, con sus «sin leer». */
export async function customerChatSummary(
  db: DbOrTx,
  orderId: string,
): Promise<{ merchant: ChatSummary | null; courier: (ChatSummary & { name: string }) | null }> {
  const ctx = await loadContext(db, orderId);
  const unread = await unreadFor(db, [orderId], ChatRole.CUSTOMER);
  return {
    merchant:
      ctx.order.status === OrderStatus.PENDING_PAYMENT
        ? null
        : { open: isOpen(ctx, ChatThread.MERCHANT), unread: unread.get(`${orderId}:${ChatThread.MERCHANT}`) ?? 0 },
    courier: ctx.courier
      ? { open: isOpen(ctx, ChatThread.COURIER), unread: unread.get(`${orderId}:${ChatThread.COURIER}`) ?? 0, name: ctx.courier.name }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Comercio
// ---------------------------------------------------------------------------

async function merchantContext(db: Db, merchantId: string, orderId: string, userId: string) {
  await getMerchantAccess(db, merchantId, userId);
  const ctx = await loadContext(db, orderId);
  // Mismo 404 para un pedido de otro comercio.
  if (ctx.order.merchantId !== merchantId) throw notFound("Pedido");
  assertThreadExists(ctx, ChatThread.MERCHANT);
  return ctx;
}

export async function getMerchantChat(db: Db, merchantId: string, orderId: string, userId: string, now = new Date()) {
  return readThread(db, await merchantContext(db, merchantId, orderId, userId), ChatThread.MERCHANT, ChatRole.MERCHANT, now);
}

export async function sendMerchantMessage(db: Db, merchantId: string, orderId: string, userId: string, body: string, now = new Date()) {
  return send(db, await merchantContext(db, merchantId, orderId, userId), ChatThread.MERCHANT, ChatRole.MERCHANT, userId, body, now);
}

/** Mensajes del cliente sin leer, por pedido (para el tablero del comercio). */
export async function merchantUnreadByOrder(db: DbOrTx, orderIds: string[]): Promise<Map<string, number>> {
  const unread = await unreadFor(db, orderIds, ChatRole.MERCHANT);
  return new Map(orderIds.map((id) => [id, unread.get(`${id}:${ChatThread.MERCHANT}`) ?? 0]));
}

/** Último mensaje a un comercio: el tablero se refresca cuando llega uno. */
export async function lastMerchantChatMessage(db: DbOrTx, merchantId: string): Promise<string> {
  const [row] = await db
    .select({ at: sql<string | null>`max(${orderMessages.createdAt})::text` })
    .from(orderMessages)
    .innerJoin(orders, eq(orders.id, orderMessages.orderId))
    .where(and(eq(orders.merchantId, merchantId), eq(orderMessages.thread, ChatThread.MERCHANT)));
  return row?.at ?? "0";
}

// ---------------------------------------------------------------------------
// Repartidor
// ---------------------------------------------------------------------------

async function courierContext(db: Db, deliveryId: string, userId: string) {
  const [d] = await db
    .select({ orderId: deliveries.orderId, userId: courierProfiles.userId })
    .from(deliveries)
    .innerJoin(courierProfiles, eq(courierProfiles.id, deliveries.courierId))
    .where(eq(deliveries.id, deliveryId));
  if (!d || d.userId !== userId || !d.orderId) throw notFound("Reparto");
  const ctx = await loadContext(db, d.orderId);
  // El envío se reasignó o se canceló: ya no es su conversación.
  if (!ctx.courier || ctx.courier.deliveryId !== deliveryId) throw notFound("Reparto");
  return ctx;
}

export async function getCourierChat(db: Db, deliveryId: string, userId: string, now = new Date()) {
  return readThread(db, await courierContext(db, deliveryId, userId), ChatThread.COURIER, ChatRole.COURIER, now);
}

export async function sendCourierMessage(db: Db, deliveryId: string, userId: string, body: string, now = new Date()) {
  return send(db, await courierContext(db, deliveryId, userId), ChatThread.COURIER, ChatRole.COURIER, userId, body, now);
}

/** Mensajes del cliente sin leer, por envío (para la lista del repartidor). */
export async function courierUnreadByDelivery(
  db: DbOrTx,
  list: Array<{ id: string; orderId: string | null; courierId: string | null }>,
): Promise<Map<string, number>> {
  const withOrder = list.filter((d) => d.orderId && d.courierId);
  if (withOrder.length === 0) return new Map();
  const rows = await db
    .select({ orderId: orderMessages.orderId, courierId: orderMessages.courierId, n: count() })
    .from(orderMessages)
    .leftJoin(
      orderChatReads,
      and(
        eq(orderChatReads.orderId, orderMessages.orderId),
        eq(orderChatReads.thread, orderMessages.thread),
        eq(orderChatReads.reader, ChatRole.COURIER),
      ),
    )
    .where(
      and(
        inArray(orderMessages.orderId, withOrder.map((d) => d.orderId!)),
        eq(orderMessages.thread, ChatThread.COURIER),
        eq(orderMessages.sender, ChatRole.CUSTOMER),
        or(isNull(orderChatReads.readAt), gt(orderMessages.createdAt, orderChatReads.readAt)),
      ),
    )
    .groupBy(orderMessages.orderId, orderMessages.courierId);
  const byKey = new Map(rows.map((r) => [`${r.orderId}:${r.courierId}`, r.n]));
  return new Map(withOrder.map((d) => [d.id, byKey.get(`${d.orderId}:${d.courierId}`) ?? 0]));
}

// ---------------------------------------------------------------------------
// Comunes
// ---------------------------------------------------------------------------

/** Mensajes de la otra parte que `reader` no leyó, por `pedido:conversación`. */
async function unreadFor(db: DbOrTx, orderIds: string[], reader: ChatRole): Promise<Map<string, number>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ orderId: orderMessages.orderId, thread: orderMessages.thread, n: count() })
    .from(orderMessages)
    .leftJoin(
      orderChatReads,
      and(eq(orderChatReads.orderId, orderMessages.orderId), eq(orderChatReads.thread, orderMessages.thread), eq(orderChatReads.reader, reader)),
    )
    .where(
      and(
        inArray(orderMessages.orderId, orderIds),
        ne(orderMessages.sender, reader),
        reader === ChatRole.MERCHANT ? eq(orderMessages.thread, ChatThread.MERCHANT) : undefined,
        or(isNull(orderChatReads.readAt), gt(orderMessages.createdAt, orderChatReads.readAt)),
      ),
    )
    .groupBy(orderMessages.orderId, orderMessages.thread);
  return new Map(rows.map((r) => [`${r.orderId}:${r.thread}`, r.n]));
}

/** Baja de cuenta (ADR 0036): lo que escribió el cliente se borra con sus pedidos. */
export async function deleteCourierChats(tx: DbOrTx, courierId: string): Promise<void> {
  await tx.delete(orderMessages).where(eq(orderMessages.courierId, courierId));
}

export async function deleteChatsForOrders(tx: DbOrTx, orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return;
  await tx.delete(orderMessages).where(inArray(orderMessages.orderId, orderIds));
  await tx.delete(orderChatReads).where(inArray(orderChatReads.orderId, orderIds));
}
