import {
  canRateUntil,
  DeliveryRatingKind,
  DeliveryStatus,
  publicRating,
  type RatingSummary,
  summarizeRatings,
} from "@pedilo/domain";
import { and, desc, eq, inArray } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { conflict, isUniqueViolation, notFound } from "../../lib/errors";
import { type DeliveryRatingFacts, deliveryRatingFacts, getMyCourierId } from "../deliveries/service";
import { getMerchantAccess } from "../merchants/service";
import { getRatableOrder } from "../orders/service";
import { deliveryRatings, merchantRatings } from "./schema";

/**
 * Calificaciones de comercios (SPEC §11.3, ADR 0031). Solo quien hizo el pedido, una vez, dentro
 * del plazo desde la entrega o el retiro.
 */

export interface MyRatingDto {
  orderId: string;
  stars: number;
  createdAt: string;
}

export async function rateOrder(
  db: Db,
  orderId: string,
  userId: string,
  input: { stars: number; comment?: string | null | undefined },
  now = new Date(),
): Promise<MyRatingDto> {
  const order = await getRatableOrder(db, orderId, userId);
  if (now > canRateUntil(order.completedAt)) {
    throw conflict("Pasó el plazo para calificar este pedido", { reason: "RATING_WINDOW_CLOSED" });
  }
  try {
    const [row] = await db
      .insert(merchantRatings)
      .values({
        orderId,
        orderCode: order.code,
        merchantId: order.merchantId,
        customerUserId: userId,
        stars: input.stars,
        comment: input.comment?.trim() || null,
      })
      .returning();
    return { orderId, stars: row!.stars, createdAt: row!.createdAt.toISOString() };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Ya calificaste este pedido", { reason: "RATING_EXISTS" });
    throw err;
  }
}

/** Las calificaciones que dejó el cliente en estos pedidos (para «Mis pedidos»). */
export async function ratingsForOrders(db: DbOrTx, orderIds: string[]): Promise<Map<string, number>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ orderId: merchantRatings.orderId, stars: merchantRatings.stars })
    .from(merchantRatings)
    .where(inArray(merchantRatings.orderId, orderIds));
  return new Map(rows.map((r) => [r.orderId, r.stars]));
}

/** Promedio público de cada comercio (solo con el mínimo de calificaciones). */
export async function publicRatings(db: DbOrTx, merchantIds: string[]): Promise<Map<string, { average: number; count: number }>> {
  if (merchantIds.length === 0) return new Map();
  const rows = await db
    .select({ merchantId: merchantRatings.merchantId, stars: merchantRatings.stars })
    .from(merchantRatings)
    .where(inArray(merchantRatings.merchantId, merchantIds));
  const out = new Map<string, { average: number; count: number }>();
  for (const id of merchantIds) {
    const pub = publicRating(summarizeRatings(rows.filter((r) => r.merchantId === id).map((r) => r.stars)));
    if (pub) out.set(id, pub);
  }
  return out;
}

export interface MerchantRatingsDto {
  summary: RatingSummary | null;
  /** ¿Ya se muestra en la app? (con el mínimo de calificaciones). */
  public: boolean;
  recent: Array<{ id: string; orderCode: string; stars: number; comment: string | null; createdAt: string }>;
  /**
   * Cómo califican el retiro los repartidores (ADR 0044). Sin el pedido ni el repartidor, para que el
   * comercio no sepa quién calificó; el promedio aparece recién con el mínimo de calificaciones.
   */
  pickup: AnonymousRatings;
}

/** Para el panel: resumen, si ya es público, y las últimas calificaciones con comentarios. */
export async function listMerchantRatings(db: Db, merchantId: string, userId: string, limit = 50): Promise<MerchantRatingsDto> {
  await getMerchantAccess(db, merchantId, userId);
  const all = await db
    .select()
    .from(merchantRatings)
    .where(eq(merchantRatings.merchantId, merchantId))
    .orderBy(desc(merchantRatings.createdAt));
  const summary = summarizeRatings(all.map((r) => r.stars));
  const pickup = await db
    .select()
    .from(deliveryRatings)
    .where(and(eq(deliveryRatings.merchantId, merchantId), eq(deliveryRatings.kind, DeliveryRatingKind.PICKUP_BY_COURIER)))
    .orderBy(desc(deliveryRatings.createdAt));
  return {
    summary,
    public: publicRating(summary) !== null,
    recent: all.slice(0, limit).map((r) => ({ id: r.id, orderCode: r.orderCode, stars: r.stars, comment: r.comment, createdAt: r.createdAt.toISOString() })),
    pickup: anonymousRatings(pickup, limit),
  };
}

/** Cuenta borrada: sus calificaciones siguen contando para el promedio, sin el comentario. */
export async function clearCustomerComments(tx: DbOrTx, userId: string): Promise<void> {
  await tx.update(merchantRatings).set({ comment: null }).where(eq(merchantRatings.customerUserId, userId));
  await tx.update(deliveryRatings).set({ comment: null }).where(eq(deliveryRatings.raterUserId, userId));
}

// ---------------------------------------------------------------------------
// Calificaciones del reparto (ADR 0044)
// ---------------------------------------------------------------------------

type RatingInput = { stars: number; comment?: string | null | undefined };

/**
 * Desde cuándo corre el plazo de 14 días para calificar, o null si este reparto no se puede
 * calificar así (sin repartidor, o todavía no llegó a ese punto).
 * - Al repartidor, el cliente: con el pedido entregado.
 * - Al repartidor, el comercio: entregado o fallido (el repartidor hizo el viaje igual).
 * - El retiro, el repartidor: desde que lo retiró.
 */
export function deliveryRatableFrom(kind: DeliveryRatingKind, d: DeliveryRatingFacts): Date | null {
  if (!d.courierId) return null;
  switch (kind) {
    case DeliveryRatingKind.COURIER_BY_CUSTOMER:
      return d.status === DeliveryStatus.DELIVERED ? (d.deliveredAt ?? d.updatedAt) : null;
    case DeliveryRatingKind.COURIER_BY_MERCHANT:
      return d.status === DeliveryStatus.DELIVERED || d.status === DeliveryStatus.DELIVERY_FAILED ? (d.deliveredAt ?? d.updatedAt) : null;
    case DeliveryRatingKind.PICKUP_BY_COURIER:
      return d.pickedUpAt;
  }
}

async function insertDeliveryRating(
  db: Db,
  kind: DeliveryRatingKind,
  d: DeliveryRatingFacts,
  raterUserId: string,
  input: RatingInput,
  now: Date,
): Promise<{ deliveryId: string; stars: number; createdAt: string }> {
  const from = deliveryRatableFrom(kind, d);
  if (!from) {
    throw conflict(
      kind === DeliveryRatingKind.PICKUP_BY_COURIER
        ? "Podés calificar el retiro cuando lo hayas retirado"
        : "Podés calificar al repartidor cuando termine el envío",
      { reason: "DELIVERY_NOT_COMPLETED" },
    );
  }
  if (now > canRateUntil(from)) throw conflict("Pasó el plazo para calificar", { reason: "RATING_WINDOW_CLOSED" });
  try {
    const [row] = await db
      .insert(deliveryRatings)
      .values({
        deliveryId: d.id,
        kind,
        courierId: d.courierId!,
        merchantId: d.merchantId,
        raterUserId,
        reference: d.reference,
        stars: input.stars,
        comment: input.comment?.trim() || null,
      })
      .returning();
    return { deliveryId: d.id, stars: row!.stars, createdAt: row!.createdAt.toISOString() };
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Ya lo calificaste", { reason: "RATING_EXISTS" });
    throw err;
  }
}

/** El cliente califica al repartidor de su pedido (solo con repartidor de Pedilo). */
export async function rateCourierByCustomer(db: Db, orderId: string, userId: string, input: RatingInput, now = new Date()) {
  await getRatableOrder(db, orderId, userId);
  const d = (await deliveryRatingFacts(db, { orderIds: [orderId] })).find((x) => x.courierId);
  if (!d) throw conflict("Este pedido no lo llevó un repartidor de Pedilo", { reason: "NO_COURIER" });
  return insertDeliveryRating(db, DeliveryRatingKind.COURIER_BY_CUSTOMER, d, userId, input, now);
}

/** El comercio califica al repartidor de uno de sus repartos. */
export async function rateCourierByMerchant(
  db: Db,
  merchantId: string,
  deliveryId: string,
  userId: string,
  input: RatingInput,
  now = new Date(),
) {
  await getMerchantAccess(db, merchantId, userId);
  const [d] = await deliveryRatingFacts(db, { ids: [deliveryId] });
  if (!d || d.merchantId !== merchantId) throw notFound("Reparto");
  return insertDeliveryRating(db, DeliveryRatingKind.COURIER_BY_MERCHANT, d, userId, input, now);
}

/** El repartidor califica el retiro en el comercio de un reparto suyo. */
export async function ratePickupByCourier(db: Db, userId: string, deliveryId: string, input: RatingInput, now = new Date()) {
  const courierId = await getMyCourierId(db, userId);
  const [d] = await deliveryRatingFacts(db, { ids: [deliveryId] });
  if (!d || d.courierId !== courierId) throw notFound("Reparto");
  return insertDeliveryRating(db, DeliveryRatingKind.PICKUP_BY_COURIER, d, userId, input, now);
}

export interface DeliveryRatingState {
  deliveryId: string;
  orderId: string | null;
  /** Estrellas que ya dio; null si todavía no calificó. */
  stars: number | null;
  /** Hasta cuándo puede calificar; null si ya calificó o no se puede. */
  ratableUntil: string | null;
}

/** En qué quedó cada reparto para un tipo de calificación (para mostrar o no la tarjeta). Solo repartos con repartidor. */
export async function deliveryRatingStates(
  db: DbOrTx,
  kind: DeliveryRatingKind,
  by: { ids: string[] } | { orderIds: string[] },
  now = new Date(),
): Promise<DeliveryRatingState[]> {
  const facts = (await deliveryRatingFacts(db, by)).filter((d) => d.courierId);
  if (facts.length === 0) return [];
  const given = await db
    .select({ deliveryId: deliveryRatings.deliveryId, stars: deliveryRatings.stars })
    .from(deliveryRatings)
    .where(and(eq(deliveryRatings.kind, kind), inArray(deliveryRatings.deliveryId, facts.map((d) => d.id))));
  const starsBy = new Map(given.map((g) => [g.deliveryId, g.stars]));
  return facts.map((d) => {
    const stars = starsBy.get(d.id) ?? null;
    const from = deliveryRatableFrom(kind, d);
    const until = from ? canRateUntil(from) : null;
    return { deliveryId: d.id, orderId: d.orderId, stars, ratableUntil: stars === null && until && until > now ? until.toISOString() : null };
  });
}

export interface AnonymousRatings {
  count: number;
  /** null mientras haya menos del mínimo: con pocas se sabría quién calificó. */
  summary: RatingSummary | null;
  comments: Array<{ stars: number; comment: string; createdAt: string }>;
}

/** Resumen sin datos de quién calificó. */
function anonymousRatings(rows: Array<{ stars: number; comment: string | null; createdAt: Date }>, limit = 50): AnonymousRatings {
  const all = summarizeRatings(rows.map((r) => r.stars));
  const enough = publicRating(all) !== null;
  return {
    count: rows.length,
    summary: enough ? all : null,
    comments: enough
      ? rows
          .filter((r) => r.comment)
          .slice(0, limit)
          .map((r) => ({ stars: r.stars, comment: r.comment!, createdAt: r.createdAt.toISOString() }))
      : [],
  };
}

const COURIER_KINDS = [DeliveryRatingKind.COURIER_BY_CUSTOMER, DeliveryRatingKind.COURIER_BY_MERCHANT];

/** Para la app del repartidor: cómo lo califican clientes y comercios, sin saber quién. */
export async function getMyCourierRatings(db: Db, userId: string): Promise<AnonymousRatings> {
  const courierId = await getMyCourierId(db, userId);
  const rows = await db
    .select()
    .from(deliveryRatings)
    .where(and(eq(deliveryRatings.courierId, courierId), inArray(deliveryRatings.kind, COURIER_KINDS)))
    .orderBy(desc(deliveryRatings.createdAt));
  return anonymousRatings(rows, 20);
}

export interface AdminCourierRatingDto {
  summary: RatingSummary | null;
  /** Las últimas con comentario, con quién calificó y el reparto. */
  recent: Array<{ kind: DeliveryRatingKind; reference: string; stars: number; comment: string; createdAt: string }>;
}

/** Para el admin: resumen de cada repartidor (todas, sin mínimo) y sus últimos comentarios. */
export async function courierRatingsForAdmin(db: DbOrTx, courierIds: string[]): Promise<Map<string, AdminCourierRatingDto>> {
  if (courierIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(deliveryRatings)
    .where(and(inArray(deliveryRatings.courierId, courierIds), inArray(deliveryRatings.kind, COURIER_KINDS)))
    .orderBy(desc(deliveryRatings.createdAt));
  return new Map(
    courierIds.map((id) => {
      const mine = rows.filter((r) => r.courierId === id);
      return [
        id,
        {
          summary: summarizeRatings(mine.map((r) => r.stars)),
          recent: mine
            .filter((r) => r.comment)
            .slice(0, 5)
            .map((r) => ({ kind: r.kind, reference: r.reference, stars: r.stars, comment: r.comment!, createdAt: r.createdAt.toISOString() })),
        },
      ];
    }),
  );
}

