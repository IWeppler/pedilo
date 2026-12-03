import { OrderStatus } from "@pedilo/domain";
import { and, count, eq, gte, inArray, lt, min, sql, type SQL } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { adBanners, adBannerStats } from "../ads/schema";
import { categories } from "../catalog/schema";
import { branches, merchants } from "../merchants/schema";
import { orderEvents, orders } from "../orders/schema";

/**
 * Métricas de ventas para el admin, de todos los comercios. Todo sale de datos que ya existen:
 * - **Pedidos y ventas**: pedidos completados (entregados o retirados), fechados el día en que se
 *   completaron (zona horaria de la liquidación). Ventas = subtotal (los productos, antes de
 *   descuentos, sin envío ni tarifa de servicio): lo que vendió el comercio.
 * - **Ticket promedio** = ventas / pedidos.
 * - **Rubro**: el rubro actual del comercio (el pedido no guarda en cuál estaba al venderse).
 * - **Banners**: impresiones y clics por día que cuenta la app (`ad_banner_stats`).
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

export interface BannerMetrics {
  bannerId: string;
  title: string;
  merchantName: string;
  impressions: number;
  clicks: number;
  /** Clics / impresiones (0–1); null sin impresiones. */
  ctr: number | null;
}

export interface SalesReport {
  from: string;
  to: string;
  timeZone: string;
  totals: SalesTotals;
  previous: SalesTotals & { from: string; to: string };
  byCategory: SalesByCategory[];
  byMerchant: SalesByMerchant[];
  banners: { impressions: number; clicks: number; ctr: number | null; items: BannerMetrics[] };
}

export async function salesReport(
  db: DbOrTx,
  { from, to, cityId, timeZone }: { from: string; to: string; cityId?: string; timeZone: string },
): Promise<SalesReport> {
  const days = daysBetween(from, to) + 1;
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(from, -days);

  const [current, previous, banners] = await Promise.all([
    salesByMerchant(db, { from, to, cityId, timeZone }),
    salesByMerchant(db, { from: previousFrom, to: previousTo, cityId, timeZone }),
    bannerMetrics(db, { from, to, cityId }),
  ]);

  const categoryMap = new Map<string, SalesByCategory>();
  for (const m of current) {
    const c = categoryMap.get(m.categoryId) ?? { categoryId: m.categoryId, name: m.categoryName, merchants: 0, orders: 0, salesMinor: 0, averageTicketMinor: null };
    c.merchants += 1;
    c.orders += m.orders;
    c.salesMinor += m.salesMinor;
    categoryMap.set(m.categoryId, c);
  }

  const impressions = banners.reduce((s, b) => s + b.impressions, 0);
  const clicks = banners.reduce((s, b) => s + b.clicks, 0);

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
    banners: { impressions, clicks, ctr: ratio(clicks, impressions), items: banners },
  };
}

/** Pedidos completados y ventas por comercio, con la fecha local de cuando se completaron. */
async function salesByMerchant(db: DbOrTx, { from, to, cityId, timeZone }: { from: string; to: string; cityId?: string; timeZone: string }) {
  // Margen de un día a cada lado para cualquier zona horaria; después se filtra por fecha local.
  const since = new Date(new Date(`${from}T00:00:00Z`).getTime() - DAY_MS);
  const until = new Date(new Date(`${to}T00:00:00Z`).getTime() + 2 * DAY_MS);

  const completed = db
    .select({ orderId: orderEvents.orderId, at: min(orderEvents.createdAt).as("completed_at") })
    .from(orderEvents)
    .where(and(inArray(orderEvents.toStatus, COMPLETED), gte(orderEvents.createdAt, since), lt(orderEvents.createdAt, until)))
    .groupBy(orderEvents.orderId)
    .as("completed");

  const localDay = sql`(${completed.at} AT TIME ZONE ${timeZone})::date`;
  const filters: (SQL | undefined)[] = [
    inArray(orders.status, COMPLETED),
    sql`${localDay} BETWEEN ${from}::date AND ${to}::date`,
    cityId ? eq(branches.cityId, cityId) : undefined,
  ];

  return db
    .select({
      merchantId: merchants.id,
      merchantName: merchants.displayName,
      categoryId: categories.id,
      categoryName: categories.name,
      orders: count(),
      salesMinor: sql<number>`coalesce(sum(${orders.subtotalMinor}), 0)`.mapWith(Number),
    })
    .from(completed)
    .innerJoin(orders, eq(orders.id, completed.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .innerJoin(categories, eq(categories.id, merchants.categoryId))
    .where(and(...filters))
    .groupBy(merchants.id, categories.id);
}

/** Impresiones y clics de cada banner en el período (los días de las estadísticas ya son locales). */
async function bannerMetrics(db: DbOrTx, { from, to, cityId }: { from: string; to: string; cityId?: string }): Promise<BannerMetrics[]> {
  const rows = await db
    .select({
      bannerId: adBanners.id,
      title: adBanners.title,
      merchantName: merchants.displayName,
      impressions: sql<number>`coalesce(sum(${adBannerStats.impressions}), 0)`.mapWith(Number),
      clicks: sql<number>`coalesce(sum(${adBannerStats.clicks}), 0)`.mapWith(Number),
    })
    .from(adBannerStats)
    .innerJoin(adBanners, eq(adBanners.id, adBannerStats.bannerId))
    .innerJoin(merchants, eq(merchants.id, adBanners.merchantId))
    .where(and(sql`${adBannerStats.day} BETWEEN ${from}::date AND ${to}::date`, cityId ? eq(adBanners.cityId, cityId) : undefined))
    .groupBy(adBanners.id, merchants.id);

  return rows.map((r) => ({ ...r, ctr: ratio(r.clicks, r.impressions) })).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
}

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
