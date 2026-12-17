import { OrderStatus } from "@pedilo/domain";
import { and, count, eq, exists, gte, inArray, lt, min, sql, type SQL } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { adBanners, adBannerStats } from "../ads/schema";
import { categories } from "../catalog/schema";
import { branches, merchants } from "../merchants/schema";
import { orderEvents, orders, type OrderSourceKind } from "../orders/schema";
import { promotionOfferStats, promotions } from "../promotions/schema";

/**
 * Métricas de ventas para el admin, de todos los comercios. Todo sale de datos que ya existen:
 * - **Pedidos y ventas**: pedidos completados (entregados o retirados), fechados el día en que se
 *   completaron (zona horaria de la liquidación). Ventas = subtotal (los productos, antes de
 *   descuentos, sin envío ni tarifa de servicio): lo que vendió el comercio.
 * - **Ticket promedio** = ventas / pedidos.
 * - **Rubro**: el rubro actual del comercio (el pedido no guarda en cuál estaba al venderse).
 * - **Banners y ofertas de la home**: impresiones y clics por día que cuenta la app
 *   (`ad_banner_stats`, `promotion_offer_stats`), y los pedidos completados que trajo cada uno: los
 *   que el cliente hizo en ese comercio después de tocarlo (`orders.source_*`, ADR 0050).
 */

const COMPLETED = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SalesTotals {
  orders: number;
  salesMinor: number;
  averageTicketMinor: number | null;
}

export interface SalesByCategory extends SalesTotals {
  categoryId: string;
  name: string;
  merchants: number;
}

export interface SalesByMerchant extends SalesTotals {
  merchantId: string;
  name: string;
  categoryName: string;
}

/** Un banner o una oferta de la home: lo que se vio, lo que se tocó y lo que se vendió por eso. */
export interface PlacementMetrics {
  id: string;
  title: string;
  merchantName: string;
  impressions: number;
  clicks: number;
  /** Clics / impresiones (0–1); null sin impresiones. */
  ctr: number | null;
  /** Pedidos completados que llegaron desde acá, y sus ventas (subtotal). */
  orders: number;
  salesMinor: number;
  /** Pedidos / clics (0–1); null sin clics. */
  conversion: number | null;
}

export interface PlacementSummary {
  impressions: number;
  clicks: number;
  ctr: number | null;
  orders: number;
  salesMinor: number;
  conversion: number | null;
  items: PlacementMetrics[];
}

export interface SalesReport {
  from: string;
  to: string;
  timeZone: string;
  totals: SalesTotals;
  previous: SalesTotals & { from: string; to: string };
  byCategory: SalesByCategory[];
  byMerchant: SalesByMerchant[];
  banners: PlacementSummary;
  offers: PlacementSummary;
}

export async function salesReport(
  db: DbOrTx,
  { from, to, cityId, timeZone }: { from: string; to: string; cityId?: string | undefined; timeZone: string },
): Promise<SalesReport> {
  const days = daysBetween(from, to) + 1;
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(from, -days);

  const [rows, previousRows, bannerStats, offerStats] = await Promise.all([
    completedSales(db, { from, to, cityId, timeZone }),
    completedSales(db, { from: previousFrom, to: previousTo, cityId, timeZone }),
    bannerViews(db, { from, to, cityId }),
    offerViews(db, { from, to, cityId }),
  ]);
  const current = byMerchantRows(rows);
  const previous = byMerchantRows(previousRows);

  const categoryMap = new Map<string, SalesByCategory>();
  for (const m of current) {
    const c = categoryMap.get(m.categoryId) ?? { categoryId: m.categoryId, name: m.categoryName, merchants: 0, orders: 0, salesMinor: 0, averageTicketMinor: null };
    c.merchants += 1;
    c.orders += m.orders;
    c.salesMinor += m.salesMinor;
    categoryMap.set(m.categoryId, c);
  }

  return {
    from,
    to,
    timeZone,
    totals: sum(current),
    previous: { from: previousFrom, to: previousTo, ...sum(previous) },
    byCategory: [...categoryMap.values()].map(withTicket).sort(bySales),
    byMerchant: current
      .map((m) => withTicket({ merchantId: m.merchantId, name: m.merchantName, categoryName: m.categoryName, orders: m.orders, salesMinor: m.salesMinor, averageTicketMinor: null }))
      .sort(bySales),
    banners: await placements(bannerStats, attributed(rows, "BANNER"), (ids) => bannerInfo(db, ids)),
    offers: await placements(offerStats, attributed(rows, "OFFER"), (ids) => offerInfo(db, ids)),
  };
}

/** Solo los eventos de pedidos de este comercio: así no se agrupan los de todos para descartarlos después. */
export const ofMerchant = (db: DbOrTx, merchantId: string | undefined) =>
  merchantId ? inArray(orderEvents.orderId, db.select({ id: orders.id }).from(orders).where(eq(orders.merchantId, merchantId))) : undefined;

/**
 * Pedidos completados y ventas por comercio y por origen, con la fecha local de cuando se
 * completaron. Una sola consulta para las tablas por comercio y la atribución de banners y ofertas.
 */
export async function completedSales(
  db: DbOrTx,
  { from, to, cityId, merchantId, timeZone }: { from: string; to: string; cityId?: string | undefined; merchantId?: string | undefined; timeZone: string },
) {
  // Margen de un día a cada lado para cualquier zona horaria; después se filtra por fecha local.
  const since = new Date(new Date(`${from}T00:00:00Z`).getTime() - DAY_MS);
  const until = new Date(new Date(`${to}T00:00:00Z`).getTime() + 2 * DAY_MS);

  const completed = db
    .select({ orderId: orderEvents.orderId, at: min(orderEvents.createdAt).as("completed_at") })
    .from(orderEvents)
    .where(and(inArray(orderEvents.toStatus, COMPLETED), gte(orderEvents.createdAt, since), lt(orderEvents.createdAt, until), ofMerchant(db, merchantId)))
    .groupBy(orderEvents.orderId)
    .as("completed");

  const localDay = sql`(${completed.at} AT TIME ZONE ${timeZone})::date`;
  const filters: (SQL | undefined)[] = [
    inArray(orders.status, COMPLETED),
    sql`${localDay} BETWEEN ${from}::date AND ${to}::date`,
    cityId ? eq(branches.cityId, cityId) : undefined,
    merchantId ? eq(orders.merchantId, merchantId) : undefined,
  ];

  return db
    .select({
      merchantId: merchants.id,
      merchantName: merchants.displayName,
      categoryId: categories.id,
      categoryName: categories.name,
      sourceKind: orders.sourceKind,
      sourceId: orders.sourceId,
      orders: count(),
      salesMinor: sql<number>`coalesce(sum(${orders.subtotalMinor}), 0)`.mapWith(Number),
    })
    .from(completed)
    .innerJoin(orders, eq(orders.id, completed.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .innerJoin(categories, eq(categories.id, merchants.categoryId))
    .where(and(...filters))
    .groupBy(merchants.id, categories.id, orders.sourceKind, orders.sourceId);
}

type SalesRow = Awaited<ReturnType<typeof completedSales>>[number];

/** Junta las filas de un mismo comercio (vienen separadas por origen). */
function byMerchantRows(rows: SalesRow[]) {
  const map = new Map<string, Omit<SalesRow, "sourceKind" | "sourceId">>();
  for (const r of rows) {
    const m = map.get(r.merchantId) ?? { ...r, orders: 0, salesMinor: 0 };
    m.orders += r.orders;
    m.salesMinor += r.salesMinor;
    map.set(r.merchantId, m);
  }
  return [...map.values()];
}

/** Pedidos y ventas por banner u oferta de origen. */
export function attributed(rows: SalesRow[], kind: OrderSourceKind) {
  const map = new Map<string, { orders: number; salesMinor: number }>();
  for (const r of rows) {
    if (r.sourceKind !== kind || !r.sourceId) continue;
    const a = map.get(r.sourceId) ?? { orders: 0, salesMinor: 0 };
    a.orders += r.orders;
    a.salesMinor += r.salesMinor;
    map.set(r.sourceId, a);
  }
  return map;
}

interface Views {
  id: string;
  title: string;
  merchantName: string;
  impressions: number;
  clicks: number;
}

/**
 * Une lo que se vio con lo que se vendió. Un banner u oferta puede tener pedidos sin impresiones en
 * el período (lo tocaron el día anterior): se busca su nombre aparte.
 */
export async function placements(
  views: Views[],
  sales: Map<string, { orders: number; salesMinor: number }>,
  info: (ids: string[]) => Promise<Omit<Views, "impressions" | "clicks">[]>,
): Promise<PlacementSummary> {
  const known = new Set(views.map((v) => v.id));
  const missing = [...sales.keys()].filter((id) => !known.has(id));
  const extra = missing.length ? (await info(missing)).map((i) => ({ ...i, impressions: 0, clicks: 0 })) : [];

  const items = [...views, ...extra]
    .map((v) => {
      const s = sales.get(v.id) ?? { orders: 0, salesMinor: 0 };
      return { ...v, ...s, ctr: ratio(v.clicks, v.impressions), conversion: ratio(s.orders, v.clicks) };
    })
    .sort((a, b) => b.orders - a.orders || b.clicks - a.clicks || b.impressions - a.impressions);

  const total = (k: "impressions" | "clicks" | "orders" | "salesMinor") => items.reduce((acc, i) => acc + i[k], 0);
  const impressions = total("impressions");
  const clicks = total("clicks");
  const orders = total("orders");
  return { impressions, clicks, ctr: ratio(clicks, impressions), orders, salesMinor: total("salesMinor"), conversion: ratio(orders, clicks), items };
}

/** Impresiones y clics de cada banner en el período (los días de las estadísticas ya son locales). */
export async function bannerViews(
  db: DbOrTx,
  { from, to, cityId, merchantId }: { from: string; to: string; cityId?: string | undefined; merchantId?: string | undefined },
): Promise<Views[]> {
  return db
    .select({
      id: adBanners.id,
      title: adBanners.title,
      merchantName: merchants.displayName,
      impressions: sql<number>`coalesce(sum(${adBannerStats.impressions}), 0)`.mapWith(Number),
      clicks: sql<number>`coalesce(sum(${adBannerStats.clicks}), 0)`.mapWith(Number),
    })
    .from(adBannerStats)
    .innerJoin(adBanners, eq(adBanners.id, adBannerStats.bannerId))
    .innerJoin(merchants, eq(merchants.id, adBanners.merchantId))
    .where(
      and(
        sql`${adBannerStats.day} BETWEEN ${from}::date AND ${to}::date`,
        cityId ? eq(adBanners.cityId, cityId) : undefined,
        merchantId ? eq(adBanners.merchantId, merchantId) : undefined,
      ),
    )
    .groupBy(adBanners.id, merchants.id);
}

/** Lo mismo para las ofertas de la home. La ciudad sale de las sucursales del comercio. */
export async function offerViews(
  db: DbOrTx,
  { from, to, cityId, merchantId }: { from: string; to: string; cityId?: string | undefined; merchantId?: string | undefined },
): Promise<Views[]> {
  const inCity = cityId
    ? exists(db.select({ one: sql`1` }).from(branches).where(and(eq(branches.merchantId, promotions.merchantId), eq(branches.cityId, cityId))))
    : undefined;
  return db
    .select({
      id: promotions.id,
      title: promotions.title,
      merchantName: merchants.displayName,
      impressions: sql<number>`coalesce(sum(${promotionOfferStats.impressions}), 0)`.mapWith(Number),
      clicks: sql<number>`coalesce(sum(${promotionOfferStats.clicks}), 0)`.mapWith(Number),
    })
    .from(promotionOfferStats)
    .innerJoin(promotions, eq(promotions.id, promotionOfferStats.promotionId))
    .innerJoin(merchants, eq(merchants.id, promotions.merchantId))
    .where(
      and(
        sql`${promotionOfferStats.day} BETWEEN ${from}::date AND ${to}::date`,
        inCity,
        merchantId ? eq(promotions.merchantId, merchantId) : undefined,
      ),
    )
    .groupBy(promotions.id, merchants.id);
}

export const bannerInfo = (db: DbOrTx, ids: string[]) =>
  db
    .select({ id: adBanners.id, title: adBanners.title, merchantName: merchants.displayName })
    .from(adBanners)
    .innerJoin(merchants, eq(merchants.id, adBanners.merchantId))
    .where(inArray(adBanners.id, ids));

export const offerInfo = (db: DbOrTx, ids: string[]) =>
  db
    .select({ id: promotions.id, title: promotions.title, merchantName: merchants.displayName })
    .from(promotions)
    .innerJoin(merchants, eq(merchants.id, promotions.merchantId))
    .where(inArray(promotions.id, ids));

function sum(rows: { orders: number; salesMinor: number }[]): SalesTotals {
  const orders = rows.reduce((s, r) => s + r.orders, 0);
  const salesMinor = rows.reduce((s, r) => s + r.salesMinor, 0);
  return withTicket({ orders, salesMinor, averageTicketMinor: null });
}

function withTicket<T extends SalesTotals>(t: T): T {
  return { ...t, averageTicketMinor: t.orders > 0 ? Math.round(t.salesMinor / t.orders) : null };
}

const bySales = (a: SalesTotals, b: SalesTotals) => b.salesMinor - a.salesMinor || b.orders - a.orders;

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** Fecha local `YYYY-MM-DD` de hoy en la zona horaria dada. */
export function localToday(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Suma días a una fecha `YYYY-MM-DD` (aritmética de calendario, sin zona horaria). */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY_MS);
}
