import {
  bestPromotion,
  type DiscountLine,
  DiscountType,
  discountLabel,
  evaluatePromotion,
  normalizeCouponCode,
  NXM_MAX_BUY,
  PromotionKind,
  type PromotionRule,
} from "@pedilo/domain";
import { and, type AnyColumn, asc, count, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";

import type { Db, DbOrTx, Tx } from "../../db/client";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { mediaUrl } from "../../lib/media";
import { type Actor, recordAudit } from "../audit/service";
import { products } from "../menu/schema";
import { productIdsOfMerchant } from "../menu/service";
import { getMerchantAccess } from "../merchants/service";
import { type PromotionImageStatus, type PromotionRow, promotionOfferStats, promotionProducts, promotionRedemptions, promotions } from "./schema";

/**
 * Promociones del comercio (SPEC §12.4, ADR 0030).
 *
 * - El comercio (dueño) crea ofertas automáticas y cupones con código.
 * - El pedido pide `resolveOrderPromotion` (la mejor que aplica) y, en su transacción,
 *   `redeemPromotion` (cupo atómico). Si el pedido no sigue, `reverseOrderPromotion`.
 */

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface PromotionDto {
  id: string;
  kind: PromotionKind;
  code: string | null;
  title: string;
  discountType: DiscountType;
  value: number;
  /** Solo N×M: cuántas paga. */
  payQuantity: number | null;
  /** «20% off», «$ 2.000 off», «2x1». */
  label: string;
  /** `null` = todo el menú. */
  productIds: string[] | null;
  minSubtotalMinor: number;
  maxDiscountMinor: number | null;
  startsAt: string;
  endsAt: string | null;
  maxRedemptions: number | null;
  perCustomerLimit: number | null;
  redemptionsCount: number;
  active: boolean;
  /** Derivado: vigente ahora (activa, dentro de fechas y con cupo). */
  live: boolean;
  /** En qué está ahora, para el panel. */
  state: "LIVE" | "SCHEDULED" | "PAUSED" | "EXHAUSTED" | "ENDED";
  /** Imagen propia para el inicio (ADR 0103) y en qué está su revisión; null si no subió. */
  image: { url: string; status: PromotionImageStatus; rejectionReason: string | null } | null;
  createdAt: string;
}

/** Lo que ve el cliente de una oferta (los cupones nunca son públicos). */
export interface PublicOfferDto {
  id: string;
  title: string;
  label: string;
  discountType: DiscountType;
  value: number;
  payQuantity: number | null;
  productIds: string[] | null;
  /** Nombres de esos productos, en orden alfabético (null = todo el menú). Para decir a qué aplica. */
  productNames: string[] | null;
  minSubtotalMinor: number;
  maxDiscountMinor: number | null;
  endsAt: string | null;
  /** Imagen propia del comercio, solo si Voyya la aprobó (ADR 0103). */
  imageUrl: string | null;
}

const isLive = (p: PromotionRow, now: Date) =>
  p.active && p.startsAt <= now && (!p.endsAt || p.endsAt > now) && (p.maxRedemptions === null || p.redemptionsCount < p.maxRedemptions);

function stateOf(p: PromotionRow, now: Date): PromotionDto["state"] {
  if (isLive(p, now)) return "LIVE";
  if (!p.active) return "PAUSED";
  if (p.startsAt > now) return "SCHEDULED";
  if (p.maxRedemptions !== null && p.redemptionsCount >= p.maxRedemptions) return "EXHAUSTED";
  return "ENDED";
}

const toRule = (p: PromotionRow, productIds: string[] | null): PromotionRule => ({
  discountType: p.discountType,
  value: p.value,
  payQuantity: p.payQuantity,
  productIds,
  minSubtotalMinor: p.minSubtotalMinor,
  maxDiscountMinor: p.maxDiscountMinor,
});

export async function productsOf(db: DbOrTx, ids: string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(promotionProducts).where(inArray(promotionProducts.promotionId, ids));
  const map = new Map<string, string[]>();
  for (const r of rows) map.set(r.promotionId, [...(map.get(r.promotionId) ?? []), r.productId]);
  return map;
}

export function toDto(p: PromotionRow, productIds: string[] | null, now: Date): PromotionDto {
  return {
    id: p.id,
    kind: p.kind,
    code: p.code,
    title: p.title,
    discountType: p.discountType,
    value: p.value,
    payQuantity: p.payQuantity,
    label: discountLabel(p),
    productIds: p.allProducts ? null : (productIds ?? []),
    minSubtotalMinor: p.minSubtotalMinor,
    maxDiscountMinor: p.maxDiscountMinor,
    startsAt: p.startsAt.toISOString(),
    endsAt: p.endsAt?.toISOString() ?? null,
    maxRedemptions: p.maxRedemptions,
    perCustomerLimit: p.perCustomerLimit,
    redemptionsCount: p.redemptionsCount,
    active: p.active,
    live: isLive(p, now),
    state: stateOf(p, now),
    image: p.imagePath && p.imageStatus ? { url: mediaUrl(p.imagePath)!, status: p.imageStatus, rejectionReason: p.imageRejectionReason } : null,
    createdAt: p.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Comercio
// ---------------------------------------------------------------------------

export interface PromotionInput {
  kind: PromotionKind;
  code?: string | null | undefined;
  title: string;
  discountType: DiscountType;
  value: number;
  payQuantity?: number | null | undefined;
  productIds?: string[] | null | undefined;
  minSubtotalMinor?: number | undefined;
  maxDiscountMinor?: number | null | undefined;
  startsAt?: string | null | undefined;
  endsAt?: string | null | undefined;
  maxRedemptions?: number | null | undefined;
  perCustomerLimit?: number | null | undefined;
  active?: boolean | undefined;
}

export async function listMerchantPromotions(db: Db, merchantId: string, userId: string, now = new Date()): Promise<PromotionDto[]> {
  await getMerchantAccess(db, merchantId, userId);
  const rows = await db.select().from(promotions).where(eq(promotions.merchantId, merchantId)).orderBy(desc(promotions.createdAt));
  const prods = await productsOf(db, rows.map((r) => r.id));
  return rows.map((r) => toDto(r, prods.get(r.id) ?? null, now));
}

async function validInput(db: DbOrTx, merchantId: string, input: PromotionInput) {
  const code = input.kind === PromotionKind.COUPON ? normalizeCouponCode(input.code ?? "") : null;
  if (input.kind === PromotionKind.COUPON && !/^[A-Z0-9-]{3,20}$/.test(code ?? "")) {
    throw badRequest("El código tiene que tener entre 3 y 20 letras o números", { field: "code" });
  }
  if (input.discountType === DiscountType.PERCENT && (input.value < 1 || input.value > 90)) {
    throw badRequest("El porcentaje tiene que estar entre 1 y 90", { field: "value" });
  }
  if (input.discountType === DiscountType.FIXED && input.value < 1) {
    throw badRequest("El monto tiene que ser mayor a cero", { field: "value" });
  }
  // Envío gratis: no tiene valor ni productos; vale para todo el pedido (con un mínimo opcional).
  const freeDelivery = input.discountType === DiscountType.FREE_DELIVERY;
  if (freeDelivery && input.productIds && input.productIds.length > 0) {
    throw badRequest("El envío gratis vale para todo el pedido: no se elige productos", { field: "productIds" });
  }
  const nxm = input.discountType === DiscountType.NXM;
  if (nxm && (input.value < 2 || input.value > NXM_MAX_BUY)) {
    throw badRequest(`En un N×M se llevan entre 2 y ${NXM_MAX_BUY} unidades`, { field: "value" });
  }
  if (nxm && (!input.payQuantity || input.payQuantity < 1 || input.payQuantity >= input.value)) {
    throw badRequest("Se paga al menos una y menos de las que se llevan (por ejemplo, 2x1 o 3x2)", { field: "payQuantity" });
  }
  const startsAt = input.startsAt ? new Date(input.startsAt) : new Date();
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (endsAt && endsAt <= startsAt) throw badRequest("La fecha de fin tiene que ser posterior a la de inicio", { field: "endsAt" });
  const productIds = freeDelivery ? null : (input.productIds ?? null);
  if (productIds) {
    if (productIds.length === 0) throw badRequest("Elegí al menos un producto, o que aplique a todo el menú", { field: "productIds" });
    const own = await productIdsOfMerchant(db, merchantId, productIds);
    if (own.size !== new Set(productIds).size) throw badRequest("Algún producto no es de este comercio", { field: "productIds" });
  }
  return {
    values: {
      kind: input.kind,
      code,
      title: input.title.trim(),
      discountType: input.discountType,
      value: freeDelivery ? 0 : input.value,
      payQuantity: nxm ? input.payQuantity! : null,
      allProducts: productIds === null,
      minSubtotalMinor: input.minSubtotalMinor ?? 0,
      maxDiscountMinor: input.discountType === DiscountType.PERCENT ? (input.maxDiscountMinor ?? null) : null,
      startsAt,
      endsAt,
      maxRedemptions: input.maxRedemptions ?? null,
      perCustomerLimit: input.perCustomerLimit === undefined ? (input.kind === PromotionKind.COUPON ? 1 : null) : input.perCustomerLimit,
      active: input.active ?? true,
    },
    productIds,
  };
}

const duplicateCode = (err: unknown) => {
  const cause = (err as { cause?: { code?: string; constraint_name?: string } }).cause ?? (err as { code?: string; constraint_name?: string });
  return cause?.code === "23505";
};

export async function createPromotion(db: Db, merchantId: string, input: PromotionInput, actor: Actor): Promise<PromotionDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  const { values, productIds } = await validInput(db, merchantId, input);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.insert(promotions).values({ merchantId, ...values }).returning();
      if (productIds) await tx.insert(promotionProducts).values(productIds.map((productId) => ({ promotionId: row!.id, productId })));
      const dto = toDto(row!, productIds, new Date());
      await recordAudit(tx, actor, { action: "promotion.create", entityType: "promotion", entityId: row!.id, after: dto });
      return dto;
    });
  } catch (err) {
    if (duplicateCode(err)) throw conflict("Ya tenés un cupón con ese código", { reason: "CODE_TAKEN" });
    throw err;
  }
}

/** Editar todo (menos el tipo). Los usos ya hechos no cambian. */
export async function updatePromotion(db: Db, merchantId: string, promotionId: string, input: PromotionInput, actor: Actor): Promise<PromotionDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  try {
    return await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(promotions)
        .where(and(eq(promotions.id, promotionId), eq(promotions.merchantId, merchantId)))
        .for("update");
      if (!current) throw notFound("Promoción");
      if (input.kind !== current.kind) throw badRequest("No se puede cambiar una oferta por un cupón ni al revés", { field: "kind" });
      const { values, productIds } = await validInput(tx, merchantId, input);
      if (values.maxRedemptions !== null && values.maxRedemptions < current.redemptionsCount) {
        throw badRequest(`Ya se usó ${current.redemptionsCount} veces: el cupo no puede ser menor`, { field: "maxRedemptions" });
      }
      const [row] = await tx.update(promotions).set(values).where(eq(promotions.id, promotionId)).returning();
      await tx.delete(promotionProducts).where(eq(promotionProducts.promotionId, promotionId));
      if (productIds) await tx.insert(promotionProducts).values(productIds.map((productId) => ({ promotionId, productId })));
      const before = toDto(current, (await productsOf(tx, [promotionId])).get(promotionId) ?? null, new Date());
      const dto = toDto(row!, productIds, new Date());
      await recordAudit(tx, actor, { action: "promotion.update", entityType: "promotion", entityId: promotionId, before, after: dto });
      return dto;
    });
  } catch (err) {
    if (duplicateCode(err)) throw conflict("Ya tenés un cupón con ese código", { reason: "CODE_TAKEN" });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Público: ofertas vigentes (los cupones no se publican)
// ---------------------------------------------------------------------------

type LiveOffer = { row: PromotionRow; productIds: string[] | null; productNames: string[] | null };

async function liveOffers(db: DbOrTx, merchantIds: string[], now: Date): Promise<LiveOffer[]> {
  if (merchantIds.length === 0) return [];
  const rows = await db
    .select()
    .from(promotions)
    .where(
      and(
        inArray(promotions.merchantId, merchantIds),
        eq(promotions.kind, PromotionKind.OFFER),
        eq(promotions.active, true),
        lte(promotions.startsAt, now),
        or(isNull(promotions.endsAt), gt(promotions.endsAt, now)),
        or(isNull(promotions.maxRedemptions), sql`${promotions.redemptionsCount} < ${promotions.maxRedemptions}`),
      ),
    )
    .orderBy(asc(promotions.createdAt));
  const prods = await productsOf(db, rows.map((r) => r.id));
  const ids = [...new Set([...prods.values()].flat())];
  const names = new Map(
    ids.length === 0
      ? []
      : (await db.select({ id: products.id, name: products.name }).from(products).where(and(inArray(products.id, ids), eq(products.active, true)))).map(
          (p) => [p.id, p.name] as const,
        ),
  );
  return rows.map((row) => {
    const productIds = row.allProducts ? null : (prods.get(row.id) ?? []);
    const productNames = productIds
      ? productIds.flatMap((id) => (names.has(id) ? [names.get(id)!] : [])).sort((a, b) => a.localeCompare(b, "es"))
      : null;
    return { row, productIds, productNames };
  });
}

const toPublic = (o: LiveOffer): PublicOfferDto => ({
  id: o.row.id,
  title: o.row.title,
  label: discountLabel(o.row),
  discountType: o.row.discountType,
  value: o.row.value,
  payQuantity: o.row.payQuantity,
  productIds: o.productIds,
  productNames: o.productNames,
  minSubtotalMinor: o.row.minSubtotalMinor,
  maxDiscountMinor: o.row.maxDiscountMinor,
  endsAt: o.row.endsAt?.toISOString() ?? null,
  imageUrl: o.row.imageStatus === "APPROVED" ? mediaUrl(o.row.imagePath) : null,
});

/** Ofertas vigentes de un comercio (menú público). */
export async function listPublicOffers(db: DbOrTx, merchantId: string, now = new Date()): Promise<PublicOfferDto[]> {
  return (await liveOffers(db, [merchantId], now)).map(toPublic);
}

/**
 * La oferta más llamativa de cada comercio, para el listado y el banner del inicio: el mayor
 * porcentaje, o el mayor monto si no hay porcentajes.
 */
export async function headlineOffers(db: DbOrTx, merchantIds: string[], now = new Date()): Promise<Map<string, PublicOfferDto>> {
  const offers = await liveOffers(db, merchantIds, now);
  // Porcentajes y N×M (un 2x1 cuenta como 50%) antes que los montos fijos.
  const score = (p: PromotionRow) =>
    p.discountType === DiscountType.PERCENT
      ? 1_000_000_000 + p.value
      : p.discountType === DiscountType.NXM
        ? 1_000_000_000 + Math.floor(((p.value - (p.payQuantity ?? p.value)) * 100) / p.value)
        : p.value;
  const best = new Map<string, LiveOffer>();
  for (const o of offers) {
    const cur = best.get(o.row.merchantId);
    if (!cur || score(o.row) > score(cur.row)) best.set(o.row.merchantId, o);
  }
  return new Map([...best].map(([id, o]) => [id, toPublic(o)]));
}

/** Comercios con envío gratis vigente, sin importar si es su oferta más llamativa (sección del inicio, ADR 0073). */
export async function merchantsWithFreeDelivery(db: DbOrTx, merchantIds: string[], now = new Date()): Promise<Set<string>> {
  const offers = await liveOffers(db, merchantIds, now);
  return new Set(offers.filter((o) => o.row.discountType === DiscountType.FREE_DELIVERY).map((o) => o.row.merchantId));
}

// ---------------------------------------------------------------------------
// Pedido: elegir, canjear y revertir
// ---------------------------------------------------------------------------

export const CouponError = {
  COUPON_INVALID: "COUPON_INVALID",
  COUPON_EXPIRED: "COUPON_EXPIRED",
  COUPON_EXHAUSTED: "COUPON_EXHAUSTED",
  COUPON_ALREADY_USED: "COUPON_ALREADY_USED",
  COUPON_MIN_NOT_MET: "COUPON_MIN_NOT_MET",
  COUPON_NOT_APPLICABLE: "COUPON_NOT_APPLICABLE",
} as const;
export type CouponError = (typeof CouponError)[keyof typeof CouponError];

export interface OrderPromotion {
  promotionId: string;
  kind: PromotionKind;
  /** Con `FREE_DELIVERY` el descuento cubre el envío, no los productos (ver `splitMerchantDiscount`). */
  discountType: DiscountType;
  label: string;
  title: string;
  code: string | null;
  discountMinor: number;
  perCustomerLimit: number | null;
}

export interface ResolvedPromotion {
  applied: OrderPromotion | null;
  /** Ingresó un cupón válido pero la oferta vigente descuenta más: se aplica la oferta. */
  couponOutdone: boolean;
}

/** Los últimos 10 dígitos: «3491 555-123», «+54 9 3491 555123» y «(3491) 555123» son el mismo número. */
export const phoneKey = (phone: string | null | undefined) => {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 6 ? digits.slice(-10) : null;
};

/**
 * Pedidos hechos con ese teléfono, desde cualquier cuenta (ADR 0077): con un mail nuevo y el
 * mismo número no se repite una promo con límite por cliente ni la bienvenida.
 */
export const samePhoneOrders = (orderId: AnyColumn, phone: string) =>
  sql`${orderId} in (select o.id from orders o where right(regexp_replace(o.customer_phone, '[^0-9]', '', 'g'), 10) = ${phone})`;

/** Lo mismo sobre la columna del pedido. La expresión es la del índice `orders_customer_phone_idx`: si cambia una, cambia la otra. */
export const samePhone = (customerPhone: AnyColumn, phone: string) =>
  sql`right(regexp_replace(${customerPhone}, '[^0-9]', '', 'g'), 10) = ${phone}`;

async function customerUses(db: DbOrTx, promotionId: string, userId: string | null, phone?: string | null): Promise<number> {
  const key = phoneKey(phone);
  if (!userId && !key) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(promotionRedemptions)
    .where(
      and(
        eq(promotionRedemptions.promotionId, promotionId),
        eq(promotionRedemptions.status, "APPLIED"),
        or(userId ? eq(promotionRedemptions.customerUserId, userId) : undefined, key ? samePhoneOrders(promotionRedemptions.orderId, key) : undefined),
      ),
    );
  return row?.n ?? 0;
}

const couponFail = (reason: CouponError, message: string, extra: Record<string, unknown> = {}) => conflict(message, { reason, ...extra });

/**
 * La promo que lleva el pedido: la mejor oferta vigente que aplica, o el cupón si descuenta más.
 * Un cupón inválido es un error (409 con `reason` COUPON_*): el cliente lo saca o lo corrige.
 */
export async function resolveOrderPromotion(
  db: DbOrTx,
  req: {
    merchantId: string;
    customerUserId: string | null;
    /** Teléfono del cliente: el límite por cliente cuenta también los pedidos con ese número. */
    customerPhone?: string | null | undefined;
    lines: DiscountLine[];
    /** Costo de envío del pedido: lo necesita el envío gratis. */
    deliveryFeeMinor: number;
    couponCode?: string | null | undefined;
    now?: Date;
  },
): Promise<ResolvedPromotion> {
  const now = req.now ?? new Date();
  const offers = await liveOffers(db, [req.merchantId], now);
  // Ofertas con límite por cliente que ya agotó: no cuentan.
  const usable: Array<{ row: PromotionRow; productIds: string[] | null }> = [];
  for (const o of offers) {
    if (o.row.perCustomerLimit === null || (await customerUses(db, o.row.id, req.customerUserId, req.customerPhone)) < o.row.perCustomerLimit) usable.push(o);
  }
  const best = bestPromotion(
    usable.map((o) => ({ ...toRule(o.row, o.productIds), source: o.row })),
    req.lines,
    { deliveryFeeMinor: req.deliveryFeeMinor },
  );
  const fromRow = (row: PromotionRow, discountMinor: number): OrderPromotion => ({
    promotionId: row.id,
    kind: row.kind,
    discountType: row.discountType,
    label: discountLabel(row),
    title: row.title,
    code: row.code,
    discountMinor,
    perCustomerLimit: row.perCustomerLimit,
  });
  const offer = best ? fromRow(best.rule.source, best.discountMinor) : null;

  const code = req.couponCode ? normalizeCouponCode(req.couponCode) : "";
  if (!code) return { applied: offer, couponOutdone: false };

  const [coupon] = await db
    .select()
    .from(promotions)
    .where(and(eq(promotions.merchantId, req.merchantId), eq(promotions.kind, PromotionKind.COUPON), eq(promotions.code, code)));
  if (!coupon || !coupon.active || coupon.startsAt > now) throw couponFail(CouponError.COUPON_INVALID, "Ese cupón no existe en este comercio");
  if (coupon.endsAt && coupon.endsAt <= now) throw couponFail(CouponError.COUPON_EXPIRED, "Ese cupón ya venció");
  if (coupon.maxRedemptions !== null && coupon.redemptionsCount >= coupon.maxRedemptions) {
    throw couponFail(CouponError.COUPON_EXHAUSTED, "Ese cupón ya se agotó");
  }
  if (coupon.perCustomerLimit !== null && (await customerUses(db, coupon.id, req.customerUserId, req.customerPhone)) >= coupon.perCustomerLimit) {
    throw couponFail(CouponError.COUPON_ALREADY_USED, "Ya usaste este cupón");
  }
  const productIds = coupon.allProducts ? null : ((await productsOf(db, [coupon.id])).get(coupon.id) ?? []);
  const result = evaluatePromotion(toRule(coupon, productIds), req.lines, { deliveryFeeMinor: req.deliveryFeeMinor });
  if (!result.ok) {
    throw result.reason === "MIN_NOT_MET"
      ? couponFail(CouponError.COUPON_MIN_NOT_MET, "Tu pedido no llega al mínimo de este cupón", { minSubtotalMinor: coupon.minSubtotalMinor })
      : result.reason === "NO_DELIVERY_FEE"
        ? couponFail(CouponError.COUPON_NOT_APPLICABLE, "Este cupón es de envío gratis: elegí envío")
        : couponFail(CouponError.COUPON_NOT_APPLICABLE, "Este cupón no aplica a los productos de tu pedido");
  }
  if (offer && offer.discountMinor >= result.discountMinor) return { applied: offer, couponOutdone: true };
  return { applied: fromRow(coupon, result.discountMinor), couponOutdone: false };
}

/**
 * Registra el uso en la transacción del pedido. El cupo se controla con un UPDATE condicional: dos
 * pedidos simultáneos no pueden pasarse. El límite por cliente se revisa con la promo bloqueada.
 */
export async function redeemPromotion(
  tx: Tx,
  p: OrderPromotion,
  orderId: string,
  customerUserId: string | null,
  customerPhone?: string | null,
): Promise<void> {
  await tx.select({ id: promotions.id }).from(promotions).where(eq(promotions.id, p.promotionId)).for("update");
  if (p.perCustomerLimit !== null && (await customerUses(tx, p.promotionId, customerUserId, customerPhone)) >= p.perCustomerLimit) {
    throw p.kind === PromotionKind.COUPON
      ? couponFail(CouponError.COUPON_ALREADY_USED, "Ya usaste este cupón")
      : conflict("Ya usaste esta oferta. Revisá el total y confirmá de nuevo.", { reason: "PROMOTION_UNAVAILABLE" });
  }
  const [taken] = await tx
    .update(promotions)
    .set({ redemptionsCount: sql`${promotions.redemptionsCount} + 1` })
    .where(and(eq(promotions.id, p.promotionId), or(isNull(promotions.maxRedemptions), sql`${promotions.redemptionsCount} < ${promotions.maxRedemptions}`)))
    .returning({ id: promotions.id });
  if (!taken) {
    throw p.kind === PromotionKind.COUPON
      ? couponFail(CouponError.COUPON_EXHAUSTED, "Ese cupón ya se agotó")
      : conflict("La oferta se agotó recién. Revisá el total y confirmá de nuevo.", { reason: "PROMOTION_UNAVAILABLE" });
  }
  await tx.insert(promotionRedemptions).values({ promotionId: p.promotionId, orderId, customerUserId, discountMinor: p.discountMinor });
}

/** El pedido no siguió (cancelado, rechazado, vencido): el uso vuelve al cupo. Idempotente. */
export async function reverseOrderPromotion(tx: Tx, orderId: string, now = new Date()): Promise<void> {
  const [r] = await tx
    .update(promotionRedemptions)
    .set({ status: "REVERSED", reversedAt: now })
    .where(and(eq(promotionRedemptions.orderId, orderId), eq(promotionRedemptions.status, "APPLIED")))
    .returning({ promotionId: promotionRedemptions.promotionId });
  if (r) {
    await tx
      .update(promotions)
      .set({ redemptionsCount: sql`greatest(${promotions.redemptionsCount} - 1, 0)` })
      .where(eq(promotions.id, r.promotionId));
  }
}

/** La oferta (no un cupón) existe y es de ese comercio (para atribuirle un pedido, ADR 0050). */
export async function isMerchantOffer(db: DbOrTx, promotionId: string, merchantId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: promotions.id })
    .from(promotions)
    .where(and(eq(promotions.id, promotionId), eq(promotions.merchantId, merchantId), eq(promotions.kind, PromotionKind.OFFER)));
  return Boolean(row);
}

/** Impresión o clic de una oferta en la home: contador del día (hora de Argentina). Ignora las que no existen. */
export async function trackOffer(db: Db, promotionId: string, kind: "impression" | "click", now = new Date()): Promise<void> {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(now);
  const [exists] = await db
    .select({ id: promotions.id })
    .from(promotions)
    .where(and(eq(promotions.id, promotionId), eq(promotions.kind, PromotionKind.OFFER)));
  if (!exists) return;
  await db
    .insert(promotionOfferStats)
    .values({ promotionId, day, impressions: kind === "impression" ? 1 : 0, clicks: kind === "click" ? 1 : 0 })
    .onConflictDoUpdate({
      target: [promotionOfferStats.promotionId, promotionOfferStats.day],
      set:
        kind === "impression"
          ? { impressions: sql`${promotionOfferStats.impressions} + 1` }
          : { clicks: sql`${promotionOfferStats.clicks} + 1` },
    });
}
