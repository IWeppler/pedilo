import { OrderStatus, type FulfillmentType, type PaymentMethod } from "@pedilo/domain";
import { and, eq, gte, inArray, lt, min, sql } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { menuSections, products } from "../menu/schema";
import { orderEvents, orderItems, orders } from "../orders/schema";
import { operationsReport } from "./insights";
import {
  addDays,
  attributed,
  bannerInfo,
  bannerViews,
  completedSales,
  daysBetween,
  offerInfo,
  offerViews,
  placements,
  type PlacementSummary,
} from "./sales";

/**
 * Reportes del panel de comercios (ventas, productos, publicidad y promociones). Como los del
 * admin, salen de los pedidos completados (entregados o retirados), fechados el día en que se
 * completaron, en la zona horaria de la liquidación. Ventas = subtotal: los productos, antes de
 * descuentos, sin envío ni tarifa de servicio.
 */

const COMPLETED = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
const DAY_MS = 24 * 60 * 60 * 1000;

interface Range {
  from: string;
  to: string;
  merchantId: string;
  timeZone: string;
}

/** Pedidos completados del comercio en el período, uno por fila, con su día local. */
async function completedOrders(db: DbOrTx, { from, to, merchantId, timeZone }: Range) {
  const since = new Date(new Date(`${from}T00:00:00Z`).getTime() - DAY_MS);
  const until = new Date(new Date(`${to}T00:00:00Z`).getTime() + 2 * DAY_MS);
  const completed = db
    .select({ orderId: orderEvents.orderId, at: min(orderEvents.createdAt).as("completed_at") })
    .from(orderEvents)
    .innerJoin(orders, eq(orders.id, orderEvents.orderId))
    .where(
      and(
        eq(orders.merchantId, merchantId),
        inArray(orderEvents.toStatus, COMPLETED),
        gte(orderEvents.createdAt, since),
        lt(orderEvents.createdAt, until),
      ),
    )
    .groupBy(orderEvents.orderId)
    .as("completed");
  const localDay = sql<string>`to_char((${completed.at} AT TIME ZONE ${timeZone})::date, 'YYYY-MM-DD')`;

  return db
    .select({
      id: orders.id,
      day: localDay,
      paymentMethod: orders.paymentMethod,
      fulfillmentType: orders.fulfillmentType,
      subtotalMinor: orders.subtotalMinor,
      discountMinor: orders.discountMinor,
      platformDiscountMinor: orders.platformDiscountMinor,
      promotionId: orders.promotionId,
      promotionTitle: orders.promotionTitle,
      couponCode: orders.couponCode,
      platformPromotionId: orders.platformPromotionId,
      platformPromotionTitle: orders.platformPromotionTitle,
    })
    .from(completed)
    .innerJoin(orders, eq(orders.id, completed.orderId))
    .where(and(inArray(orders.status, COMPLETED), sql`(${completed.at} AT TIME ZONE ${timeZone})::date BETWEEN ${from}::date AND ${to}::date`));
}

type OrderRow = Awaited<ReturnType<typeof completedOrders>>[number];

const previousRange = (r: Range): Range => {
  const days = daysBetween(r.from, r.to) + 1;
  return { ...r, from: addDays(r.from, -days), to: addDays(r.from, -1) };
};

// ---------------------------------------------------------------- ventas

export interface Totals {
  orders: number;
  salesMinor: number;
  averageTicketMinor: number | null;
}

export interface MerchantSalesReport {
  from: string;
  to: string;
  totals: Totals;
  previous: Totals & { from: string; to: string };
  /** Un registro por día del período, con ceros los días sin ventas. */
  days: { date: string; orders: number; salesMinor: number }[];
  byPaymentMethod: { method: PaymentMethod; orders: number; salesMinor: number }[];
  byFulfillment: { type: FulfillmentType; orders: number; salesMinor: number }[];
  /** Pedidos que llegaron en el período y no se completaron. */
  lost: { rejected: number; cancelled: number; expired: number; placed: number };
}

export async function merchantSalesReport(db: DbOrTx, range: Range): Promise<MerchantSalesReport> {
  const prev = previousRange(range);
  const [rows, previousRows, ops] = await Promise.all([completedOrders(db, range), completedOrders(db, prev), operationsReport(db, range)]);

  const days = new Map<string, { orders: number; salesMinor: number }>();
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.set(d, { orders: 0, salesMinor: 0 });
  for (const r of rows) {
    const d = days.get(r.day);
    if (!d) continue;
    d.orders += 1;
    d.salesMinor += r.subtotalMinor;
  }

  const group = <K extends string>(keys: readonly K[], keyOf: (r: OrderRow) => K) =>
    keys.map((k) => {
      const list = rows.filter((r) => keyOf(r) === k);
      return { key: k, orders: list.length, salesMinor: list.reduce((s, r) => s + r.subtotalMinor, 0) };
    });

  return {
    from: range.from,
    to: range.to,
    totals: totalsOf(rows),
    previous: { from: prev.from, to: prev.to, ...totalsOf(previousRows) },
    days: [...days.entries()].map(([date, d]) => ({ date, ...d })),
    byPaymentMethod: group(["CASH", "TRANSFER", "MERCADO_PAGO"] as const, (r) => r.paymentMethod).map(({ key, ...g }) => ({ method: key, ...g })),
    byFulfillment: group(["DELIVERY", "PICKUP"] as const, (r) => r.fulfillmentType).map(({ key, ...g }) => ({ type: key, ...g })),
    lost: { rejected: ops.outcomes.rejected, cancelled: ops.outcomes.cancelled, expired: ops.outcomes.expired, placed: ops.outcomes.placed },
  };
}

function totalsOf(rows: { subtotalMinor: number }[]): Totals {
  const salesMinor = rows.reduce((s, r) => s + r.subtotalMinor, 0);
  return { orders: rows.length, salesMinor, averageTicketMinor: rows.length > 0 ? Math.round(salesMinor / rows.length) : null };
}

// ---------------------------------------------------------------- productos

export interface ProductSales {
  /** null si el producto ya no existe en el catálogo (se agrupa por el nombre que tenía). */
  productId: string | null;
  name: string;
  section: string | null;
  units: number;
  salesMinor: number;
  /** En cuántos pedidos apareció. */
  orders: number;
}

export interface MerchantProductsReport {
  from: string;
  to: string;
  products: ProductSales[];
  sections: { name: string; units: number; salesMinor: number }[];
  /** Productos activos del catálogo que no se vendieron en el período. */
  unsold: { productId: string; name: string; section: string | null }[];
  /** Unidades por semana (lunes a domingo) de los 5 productos que más facturaron. */
  trend: { weeks: string[]; products: { productId: string | null; name: string; units: number[] }[] };
}

export async function merchantProductsReport(db: DbOrTx, range: Range): Promise<MerchantProductsReport> {
  const done = await completedOrders(db, range);
  const dayOf = new Map(done.map((o) => [o.id, o.day]));
  const ids = [...dayOf.keys()];

  const [items, catalog] = await Promise.all([
    ids.length
      ? db
          .select({
            orderId: orderItems.orderId,
            productId: orderItems.productId,
            name: orderItems.productName,
            quantity: orderItems.quantity,
            totalMinor: orderItems.totalMinor,
            section: menuSections.name,
          })
          .from(orderItems)
          .leftJoin(products, eq(products.id, orderItems.productId))
          .leftJoin(menuSections, eq(menuSections.id, products.sectionId))
          .where(inArray(orderItems.orderId, ids))
      : Promise.resolve([]),
    db
      .select({ productId: products.id, name: products.name, section: menuSections.name })
      .from(products)
      .leftJoin(menuSections, eq(menuSections.id, products.sectionId))
      .where(and(eq(products.merchantId, range.merchantId), eq(products.active, true))),
  ]);

  // Agrupado por producto; los que ya no existen, por el nombre con que se vendieron.
  const keyOf = (i: { productId: string | null; name: string }) => i.productId ?? `name:${i.name}`;
  const byProduct = new Map<string, ProductSales & { orderIds: Set<string> }>();
  for (const i of items) {
    const p = byProduct.get(keyOf(i)) ?? { productId: i.productId, name: i.name, section: i.section, units: 0, salesMinor: 0, orders: 0, orderIds: new Set() };
    p.units += i.quantity;
    p.salesMinor += i.totalMinor;
    p.orderIds.add(i.orderId);
    byProduct.set(keyOf(i), p);
  }
  const list = [...byProduct.values()]
    .map(({ orderIds, ...p }) => ({ ...p, orders: orderIds.size }))
    .sort((a, b) => b.units - a.units || b.salesMinor - a.salesMinor);

  const sections = new Map<string, { name: string; units: number; salesMinor: number }>();
  for (const p of list) {
    const name = p.section ?? "Sin sección";
    const s = sections.get(name) ?? { name, units: 0, salesMinor: 0 };
    s.units += p.units;
    s.salesMinor += p.salesMinor;
    sections.set(name, s);
  }

  const sold = new Set(list.map((p) => p.productId));
  const unsold = catalog.filter((c) => !sold.has(c.productId));

  // Evolución semanal de los que más facturaron.
  const weeks: string[] = [];
  for (let w = mondayOf(range.from); w <= range.to; w = addDays(w, 7)) weeks.push(w);
  const top = [...list].sort((a, b) => b.salesMinor - a.salesMinor).slice(0, 5);
  const trend = top.map((p) => {
    const units = weeks.map(() => 0);
    for (const i of items) {
      if (keyOf(i) !== keyOf(p)) continue;
      const w = weeks.indexOf(mondayOf(dayOf.get(i.orderId)!));
      if (w >= 0) units[w]! += i.quantity;
    }
    return { productId: p.productId, name: p.name, units };
  });

  return {
    from: range.from,
    to: range.to,
    products: list,
    sections: [...sections.values()].sort((a, b) => b.salesMinor - a.salesMinor),
    unsold,
    trend: { weeks, products: trend },
  };
}

/** Lunes de la semana de una fecha `YYYY-MM-DD`. */
function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return addDays(date, -((weekday + 6) % 7));
}

// ---------------------------------------------------------------- publicidad y promociones

export interface MerchantMarketingReport {
  from: string;
  to: string;
  banners: PlacementSummary;
  offers: PlacementSummary;
  promotions: {
    /** Descuentos que pagó el comercio (sus promos y cupones). */
    merchantDiscountMinor: number;
    /** Descuentos que pagó Pedilo (se acreditan en la liquidación, ADR 0047). */
    platformDiscountMinor: number;
    couponOrders: number;
    couponSalesMinor: number;
    /** Uso de cada promo propia y de cada promo de Pedilo, en pedidos completados. */
    items: {
      id: string;
      title: string;
      paidBy: "MERCHANT" | "PEDILO";
      coupon: string | null;
      uses: number;
      salesMinor: number;
      discountMinor: number;
    }[];
  };
}

export async function merchantMarketingReport(db: DbOrTx, range: Range): Promise<MerchantMarketingReport> {
  const [rows, sources, bViews, oViews] = await Promise.all([
    completedOrders(db, range),
    completedSales(db, range),
    bannerViews(db, range),
    offerViews(db, range),
  ]);

  const items = new Map<string, MerchantMarketingReport["promotions"]["items"][number]>();
  const add = (id: string, title: string, paidBy: "MERCHANT" | "PEDILO", coupon: string | null, r: OrderRow, discountMinor: number) => {
    const key = `${paidBy}:${id}`;
    const p = items.get(key) ?? { id, title, paidBy, coupon, uses: 0, salesMinor: 0, discountMinor: 0 };
    p.uses += 1;
    p.salesMinor += r.subtotalMinor;
    p.discountMinor += discountMinor;
    items.set(key, p);
  };
  for (const r of rows) {
    if (r.promotionId) add(r.promotionId, r.promotionTitle ?? "Promo", "MERCHANT", r.couponCode, r, r.discountMinor);
    if (r.platformPromotionId) add(r.platformPromotionId, r.platformPromotionTitle ?? "Promo de Pedilo", "PEDILO", null, r, r.platformDiscountMinor);
  }
  const withCoupon = rows.filter((r) => r.couponCode);

  return {
    from: range.from,
    to: range.to,
    banners: await placements(bViews, attributed(sources, "BANNER"), (ids) => bannerInfo(db, ids)),
    offers: await placements(oViews, attributed(sources, "OFFER"), (ids) => offerInfo(db, ids)),
    promotions: {
      merchantDiscountMinor: rows.reduce((s, r) => s + r.discountMinor, 0),
      platformDiscountMinor: rows.reduce((s, r) => s + r.platformDiscountMinor, 0),
      couponOrders: withCoupon.length,
      couponSalesMinor: withCoupon.reduce((s, r) => s + r.subtotalMinor, 0),
      items: [...items.values()].sort((a, b) => b.uses - a.uses),
    },
  };
}
