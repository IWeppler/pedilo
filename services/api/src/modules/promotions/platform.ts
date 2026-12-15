import {
  evaluatePlatformPromotion,
  normalizeCouponCode,
  PlatformBenefit,
  PlatformPromotionKind,
  platformDiscountLabel,
} from "@pedilo/domain";
import { and, count, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";

import type { Db, DbOrTx, Tx } from "../../db/client";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import {
  type PlatformPromotionRow,
  platformPromotionCities,
  platformPromotionMerchants,
  platformPromotionRedemptions,
  platformPromotions,
} from "./schema";
import { CouponError, phoneKey, samePhoneOrders } from "./service";

/**
 * Promos de Pedilo (ADR 0047): bienvenida, envío gratis, cupón de campaña y descuento automático
 * por ciudad y fechas. Las paga Pedilo, se suman a la del comercio (que se aplica primero) y al
 * comercio se le acredita el descuento en la liquidación. Una por pedido: la que más descuenta, o
 * el cupón si el cliente puso uno.
 */

export interface PlatformPromotionDto {
  id: string;
  kind: PlatformPromotionKind;
  code: string | null;
  title: string;
  benefit: PlatformBenefit;
  value: number;
  label: string;
  minSubtotalMinor: number;
  maxDiscountMinor: number | null;
  /** null = todas. */
  cityIds: string[] | null;
  /** null = todos. */
  merchantIds: string[] | null;
  startsAt: string;
  endsAt: string | null;
  maxRedemptions: number | null;
  perCustomerLimit: number | null;
  redemptionsCount: number;
  /** Lo que lleva pagado Pedilo en pedidos vigentes (centavos). */
  fundedMinor: number;
  active: boolean;
  live: boolean;
  createdAt: string;
}

export interface PlatformPromotionInput {
  kind: PlatformPromotionKind;
  code?: string | null | undefined;
  title: string;
  benefit: PlatformBenefit;
  value: number;
  minSubtotalMinor?: number | undefined;
  maxDiscountMinor?: number | null | undefined;
  cityIds?: string[] | null | undefined;
  merchantIds?: string[] | null | undefined;
  startsAt?: string | null | undefined;
  endsAt?: string | null | undefined;
  maxRedemptions?: number | null | undefined;
  perCustomerLimit?: number | null | undefined;
  active?: boolean | undefined;
}

/** La promo de Pedilo que lleva un pedido. */
export interface OrderPlatformPromotion {
  promotionId: string;
  kind: PlatformPromotionKind;
  label: string;
  title: string;
  code: string | null;
  discountMinor: number;
  perCustomerLimit: number | null;
}

const isLive = (p: PlatformPromotionRow, now: Date) =>
  p.active && p.startsAt <= now && (!p.endsAt || p.endsAt > now) && (p.maxRedemptions === null || p.redemptionsCount < p.maxRedemptions);

async function scopesOf(db: DbOrTx, ids: string[]) {
  const cities = new Map<string, string[]>();
  const merchants = new Map<string, string[]>();
  if (ids.length === 0) return { cities, merchants };
  const [c, m] = await Promise.all([
    db.select().from(platformPromotionCities).where(inArray(platformPromotionCities.promotionId, ids)),
    db.select().from(platformPromotionMerchants).where(inArray(platformPromotionMerchants.promotionId, ids)),
  ]);
  for (const r of c) cities.set(r.promotionId, [...(cities.get(r.promotionId) ?? []), r.cityId]);
  for (const r of m) merchants.set(r.promotionId, [...(merchants.get(r.promotionId) ?? []), r.merchantId]);
  return { cities, merchants };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export async function listPlatformPromotions(db: Db, now = new Date()): Promise<PlatformPromotionDto[]> {
  const rows = await db.select().from(platformPromotions).orderBy(desc(platformPromotions.createdAt));
  const ids = rows.map((r) => r.id);
  const { cities, merchants } = await scopesOf(db, ids);
  const funded = ids.length
    ? await db
        .select({ id: platformPromotionRedemptions.promotionId, total: sql<number>`coalesce(sum(${platformPromotionRedemptions.discountMinor}), 0)::int` })
        .from(platformPromotionRedemptions)
        .where(and(inArray(platformPromotionRedemptions.promotionId, ids), eq(platformPromotionRedemptions.status, "APPLIED")))
        .groupBy(platformPromotionRedemptions.promotionId)
    : [];
  const fundedBy = new Map(funded.map((f) => [f.id, f.total]));
  return rows.map((p) => ({
    id: p.id,
    kind: p.kind,
    code: p.code,
    title: p.title,
    benefit: p.benefit,
    value: p.value,
    label: platformDiscountLabel(p),
    minSubtotalMinor: p.minSubtotalMinor,
    maxDiscountMinor: p.maxDiscountMinor,
    cityIds: p.allCities ? null : (cities.get(p.id) ?? []),
    merchantIds: p.allMerchants ? null : (merchants.get(p.id) ?? []),
    startsAt: p.startsAt.toISOString(),
    endsAt: p.endsAt?.toISOString() ?? null,
    maxRedemptions: p.maxRedemptions,
    perCustomerLimit: p.perCustomerLimit,
    redemptionsCount: p.redemptionsCount,
    fundedMinor: fundedBy.get(p.id) ?? 0,
    active: p.active,
    live: isLive(p, now),
    createdAt: p.createdAt.toISOString(),
  }));
}

function validValues(input: PlatformPromotionInput) {
  const coupon = input.kind === PlatformPromotionKind.COUPON;
  const code = coupon ? normalizeCouponCode(input.code ?? "") : null;
  if (coupon && !/^[A-Z0-9]{3,20}$/.test(code!)) throw badRequest("El código va de 3 a 20 letras o números", { field: "code" });
  if (input.benefit === PlatformBenefit.PERCENT && (input.value < 1 || input.value > 90)) {
    throw badRequest("El porcentaje tiene que estar entre 1 y 90", { field: "value" });
  }
  if (input.benefit === PlatformBenefit.FIXED && input.value < 1) throw badRequest("Poné cuánto descuenta", { field: "value" });
  const startsAt = input.startsAt ? new Date(input.startsAt) : new Date();
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (endsAt && endsAt <= startsAt) throw badRequest("La fecha de fin tiene que ser posterior al inicio", { field: "endsAt" });
  if (input.cityIds && input.cityIds.length === 0) throw badRequest("Elegí al menos una ciudad", { field: "cityIds" });
  if (input.merchantIds && input.merchantIds.length === 0) throw badRequest("Elegí al menos un comercio", { field: "merchantIds" });
  // La bienvenida es una vez por cliente; los cupones, por defecto también.
  const welcome = input.kind === PlatformPromotionKind.WELCOME;
  return {
    kind: input.kind,
    code,
    title: input.title.trim(),
    benefit: input.benefit,
    value: input.benefit === PlatformBenefit.FREE_DELIVERY ? 0 : input.value,
    minSubtotalMinor: input.minSubtotalMinor ?? 0,
    maxDiscountMinor: input.benefit === PlatformBenefit.PERCENT ? (input.maxDiscountMinor ?? null) : null,
    allCities: !input.cityIds,
    allMerchants: !input.merchantIds,
    startsAt,
    endsAt,
    maxRedemptions: input.maxRedemptions ?? null,
    perCustomerLimit: welcome ? 1 : input.perCustomerLimit === undefined ? (coupon ? 1 : null) : input.perCustomerLimit,
    active: input.active ?? true,
  };
}

async function saveScopes(tx: Tx, id: string, input: PlatformPromotionInput) {
  await tx.delete(platformPromotionCities).where(eq(platformPromotionCities.promotionId, id));
  await tx.delete(platformPromotionMerchants).where(eq(platformPromotionMerchants.promotionId, id));
  if (input.cityIds?.length) await tx.insert(platformPromotionCities).values([...new Set(input.cityIds)].map((cityId) => ({ promotionId: id, cityId })));
  if (input.merchantIds?.length) {
    await tx.insert(platformPromotionMerchants).values([...new Set(input.merchantIds)].map((merchantId) => ({ promotionId: id, merchantId })));
  }
}

async function assertCodeFree(tx: Tx, code: string | null, exceptId?: string) {
  if (!code) return;
  const [taken] = await tx.select({ id: platformPromotions.id }).from(platformPromotions).where(eq(platformPromotions.code, code));
  if (taken && taken.id !== exceptId) throw conflict("Ya hay una promo de Pedilo con ese código", { reason: "CODE_TAKEN", field: "code" });
}

export async function createPlatformPromotion(db: Db, input: PlatformPromotionInput, actor: Actor): Promise<PlatformPromotionDto> {
  const values = validValues(input);
  const id = await db.transaction(async (tx) => {
    await assertCodeFree(tx, values.code);
    const [row] = await tx.insert(platformPromotions).values(values).returning({ id: platformPromotions.id });
    await saveScopes(tx, row!.id, input);
    await recordAudit(tx, actor, { action: "platform_promotion.create", entityType: "platform_promotion", entityId: row!.id, after: { ...values, cityIds: input.cityIds, merchantIds: input.merchantIds } });
    return row!.id;
  });
  return (await listPlatformPromotions(db)).find((p) => p.id === id)!;
}

export async function updatePlatformPromotion(db: Db, id: string, input: PlatformPromotionInput, actor: Actor): Promise<PlatformPromotionDto> {
  const values = validValues(input);
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(platformPromotions).where(eq(platformPromotions.id, id)).for("update");
    if (!before) throw notFound("Promo");
    if (before.kind !== values.kind) throw badRequest("No se puede cambiar el tipo de una promo: creá otra", { field: "kind" });
    await assertCodeFree(tx, values.code, id);
    await tx.update(platformPromotions).set({ ...values, updatedAt: new Date() }).where(eq(platformPromotions.id, id));
    await saveScopes(tx, id, input);
    await recordAudit(tx, actor, { action: "platform_promotion.update", entityType: "platform_promotion", entityId: id, before, after: values });
  });
  return (await listPlatformPromotions(db)).find((p) => p.id === id)!;
}

// ---------------------------------------------------------------------------
// Pedidos
// ---------------------------------------------------------------------------

async function customerUses(db: DbOrTx, promotionId: string, userId: string | null, phone?: string | null): Promise<number> {
  const key = phoneKey(phone);
  if (!userId && !key) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(platformPromotionRedemptions)
    .where(
      and(
        eq(platformPromotionRedemptions.promotionId, promotionId),
        eq(platformPromotionRedemptions.status, "APPLIED"),
        or(
          userId ? eq(platformPromotionRedemptions.customerUserId, userId) : undefined,
          key ? samePhoneOrders(platformPromotionRedemptions.orderId, key) : undefined,
        ),
      ),
    );
  return row?.n ?? 0;
}

/** ¿El código es un cupón de Pedilo? (los códigos de Pedilo le ganan a los del comercio). */
export async function isPlatformCouponCode(db: DbOrTx, raw: string | null | undefined): Promise<boolean> {
  const code = raw ? normalizeCouponCode(raw) : "";
  if (!code) return false;
  const [row] = await db.select({ id: platformPromotions.id }).from(platformPromotions).where(eq(platformPromotions.code, code));
  return !!row;
}

const couponFail = (reason: CouponError, message: string, extra: Record<string, unknown> = {}) => conflict(message, { reason, ...extra });

export interface PlatformOrderContext {
  merchantId: string;
  cityId: string;
  customerUserId: string | null;
  /** Teléfono del cliente: el límite por cliente cuenta también los pedidos con ese número (ADR 0077). */
  customerPhone?: string | null | undefined;
  /** El cliente no tiene pedidos que hayan seguido (para la bienvenida). */
  firstOrder: boolean;
  subtotalMinor: number;
  merchantDiscountMinor: number;
  deliveryFeeMinor: number;
  couponCode?: string | null | undefined;
  now?: Date;
}

/**
 * La promo de Pedilo del pedido: con cupón de Pedilo, ese (si no sirve, 409 COUPON_*); si no, la
 * automática o de bienvenida que más descuenta entre las que alcanzan a la ciudad y al comercio.
 */
export async function resolvePlatformPromotion(db: DbOrTx, ctx: PlatformOrderContext): Promise<OrderPlatformPromotion | null> {
  const now = ctx.now ?? new Date();
  const order = { subtotalMinor: ctx.subtotalMinor, merchantDiscountMinor: ctx.merchantDiscountMinor, deliveryFeeMinor: ctx.deliveryFeeMinor };
  const code = ctx.couponCode ? normalizeCouponCode(ctx.couponCode) : "";
  const toOrder = (p: PlatformPromotionRow, discountMinor: number): OrderPlatformPromotion => ({
    promotionId: p.id,
    kind: p.kind,
    label: platformDiscountLabel(p),
    title: p.title,
    code: p.code,
    discountMinor,
    perCustomerLimit: p.perCustomerLimit,
  });

  const rows = code
    ? await db.select().from(platformPromotions).where(eq(platformPromotions.code, code))
    : await db
        .select()
        .from(platformPromotions)
        .where(
          and(
            eq(platformPromotions.active, true),
            inArray(platformPromotions.kind, ctx.firstOrder ? [PlatformPromotionKind.AUTO, PlatformPromotionKind.WELCOME] : [PlatformPromotionKind.AUTO]),
            lte(platformPromotions.startsAt, now),
            or(isNull(platformPromotions.endsAt), gt(platformPromotions.endsAt, now)),
          ),
        );
  const { cities, merchants } = await scopesOf(db, rows.map((r) => r.id));
  const reaches = (p: PlatformPromotionRow) =>
    (p.allCities || (cities.get(p.id) ?? []).includes(ctx.cityId)) && (p.allMerchants || (merchants.get(p.id) ?? []).includes(ctx.merchantId));

  if (code) {
    const coupon = rows[0];
    if (!coupon) return null;
    if (!coupon.active || coupon.startsAt > now) throw couponFail(CouponError.COUPON_INVALID, "Ese cupón no existe");
    if (coupon.endsAt && coupon.endsAt <= now) throw couponFail(CouponError.COUPON_EXPIRED, "Ese cupón ya venció");
    if (!reaches(coupon)) throw couponFail(CouponError.COUPON_NOT_APPLICABLE, "Este cupón no vale en este comercio");
    if (coupon.maxRedemptions !== null && coupon.redemptionsCount >= coupon.maxRedemptions) throw couponFail(CouponError.COUPON_EXHAUSTED, "Ese cupón ya se agotó");
    if (coupon.perCustomerLimit !== null && (await customerUses(db, coupon.id, ctx.customerUserId, ctx.customerPhone)) >= coupon.perCustomerLimit) {
      throw couponFail(CouponError.COUPON_ALREADY_USED, "Ya usaste este cupón");
    }
    const result = evaluatePlatformPromotion(coupon, order);
    if (!result.ok) {
      throw result.reason === "MIN_NOT_MET"
        ? couponFail(CouponError.COUPON_MIN_NOT_MET, "Tu pedido no llega al mínimo de este cupón", { minSubtotalMinor: coupon.minSubtotalMinor })
        : couponFail(CouponError.COUPON_NOT_APPLICABLE, result.reason === "NO_DELIVERY_FEE" ? "Este cupón es de envío gratis: elegí envío" : "Este cupón no aplica a tu pedido");
    }
    return toOrder(coupon, result.discountMinor);
  }

  let best: OrderPlatformPromotion | null = null;
  for (const p of rows) {
    if (!isLive(p, now) || !reaches(p)) continue;
    if (p.kind === PlatformPromotionKind.WELCOME && !ctx.customerUserId) continue;
    const result = evaluatePlatformPromotion(p, order);
    if (!result.ok || (best && best.discountMinor >= result.discountMinor)) continue;
    if (p.perCustomerLimit !== null && (await customerUses(db, p.id, ctx.customerUserId, ctx.customerPhone)) >= p.perCustomerLimit) continue;
    best = toOrder(p, result.discountMinor);
  }
  return best;
}

/** Uso en la transacción del pedido, con cupo atómico (igual que las del comercio). */
export async function redeemPlatformPromotion(
  tx: Tx,
  p: OrderPlatformPromotion,
  orderId: string,
  customerUserId: string | null,
  customerPhone?: string | null,
): Promise<void> {
  const coupon = p.kind === PlatformPromotionKind.COUPON;
  await tx.select({ id: platformPromotions.id }).from(platformPromotions).where(eq(platformPromotions.id, p.promotionId)).for("update");
  if (p.perCustomerLimit !== null && (await customerUses(tx, p.promotionId, customerUserId, customerPhone)) >= p.perCustomerLimit) {
    throw coupon
      ? couponFail(CouponError.COUPON_ALREADY_USED, "Ya usaste este cupón")
      : conflict("Ya usaste esta promo de Pedilo. Revisá el total y confirmá de nuevo.", { reason: "PROMOTION_UNAVAILABLE" });
  }
  const [taken] = await tx
    .update(platformPromotions)
    .set({ redemptionsCount: sql`${platformPromotions.redemptionsCount} + 1` })
    .where(
      and(
        eq(platformPromotions.id, p.promotionId),
        or(isNull(platformPromotions.maxRedemptions), sql`${platformPromotions.redemptionsCount} < ${platformPromotions.maxRedemptions}`),
      ),
    )
    .returning({ id: platformPromotions.id });
  if (!taken) {
    throw coupon
      ? couponFail(CouponError.COUPON_EXHAUSTED, "Ese cupón ya se agotó")
      : conflict("La promo de Pedilo se agotó recién. Revisá el total y confirmá de nuevo.", { reason: "PROMOTION_UNAVAILABLE" });
  }
  await tx.insert(platformPromotionRedemptions).values({ promotionId: p.promotionId, orderId, customerUserId, discountMinor: p.discountMinor });
}

/** El pedido no siguió: el uso vuelve al cupo. Idempotente. */
export async function reversePlatformPromotion(tx: Tx, orderId: string, now = new Date()): Promise<void> {
  const [r] = await tx
    .update(platformPromotionRedemptions)
    .set({ status: "REVERSED", reversedAt: now })
    .where(and(eq(platformPromotionRedemptions.orderId, orderId), eq(platformPromotionRedemptions.status, "APPLIED")))
    .returning({ promotionId: platformPromotionRedemptions.promotionId });
  if (r) {
    await tx
      .update(platformPromotions)
      .set({ redemptionsCount: sql`greatest(${platformPromotions.redemptionsCount} - 1, 0)` })
      .where(eq(platformPromotions.id, r.promotionId));
  }
}
