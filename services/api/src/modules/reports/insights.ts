import { OrderStatus } from "@pedilo/domain";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { categories } from "../catalog/schema";
import { claims } from "../claims/schema";
import { deliveries } from "../deliveries/schema";
import { branches, merchants } from "../merchants/schema";
import { orderEvents, orders } from "../orders/schema";
import { merchantRatings } from "../ratings/schema";
import { addDays, daysBetween, localToday } from "./sales";

/**
 * Métricas de clientes y de operación para el admin. Como las de ventas, salen de los pedidos y
 * sus eventos; no hay tablas propias. Se calculan en memoria: alcanza para el volumen de una
 * ciudad chica, y si crece se pasa a vistas materializadas.
 *
 * - **Cliente**: el usuario con cuenta; los pedidos de invitado (anteriores a ADR 0026) se agrupan
 *   por teléfono.
 * - **Clientes** cuenta pedidos completados, fechados el día en que se completaron.
 * - **Operación** cuenta los pedidos que llegaron al comercio (PLACED), fechados ese día, termine
 *   como termine.
 */

const COMPLETED: OrderStatus[] = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
const READY: OrderStatus[] = [OrderStatus.READY, OrderStatus.READY_FOR_PICKUP];
const RETENTION_DAYS = [30, 60, 90] as const;

interface Range {
  from: string;
  to: string;
  cityId?: string | undefined;
  /** Solo los pedidos de este comercio (el reporte del panel de comercios). */
  merchantId?: string | undefined;
  timeZone: string;
}

// ---------------------------------------------------------------- clientes

export interface CustomersReport {
  from: string;
  to: string;
  /** Clientes con al menos un pedido completado en el período. */
  activeCustomers: number;
  /** Su primer pedido completado (en toda la historia) cayó en el período. */
  newCustomers: number;
  /** Ya habían comprado antes del período y volvieron a comprar. */
  returningCustomers: number;
  /** Compraron dos veces o más dentro del período. */
  repeatCustomers: number;
  /** Clientes nuevos del período que, hasta hoy, no volvieron a comprar. */
  oneTimeCustomers: number;
  orders: number;
  ordersPerCustomer: number | null;
  /** Mediana de días entre dos pedidos seguidos del mismo cliente, dentro del período. */
  medianDaysBetweenOrders: number | null;
  registered: { customers: number; orders: number };
  guests: { customers: number; orders: number };
  /** Cuántos clientes hicieron 1, 2, 3–4 y 5 o más pedidos en el período. */
  frequency: { label: string; customers: number }[];
  months: { month: string; newCustomers: number; activeCustomers: number; orders: number }[];
  /**
   * Cohortes por mes del primer pedido (los meses del período). Para cada plazo, de los clientes
   * cuyo primer pedido ya tiene esa antigüedad, qué parte volvió a comprar dentro de ese plazo.
   */
  cohorts: { month: string; customers: number; retention: { days: number; eligible: number; rate: number | null }[] }[];
  /** Pedidos completados por día de la semana (1 = lunes … 7 = domingo) y hora en que se hicieron. */
  heatmap: { weekday: number; hour: number; orders: number }[];
  byCategory: { name: string; customers: number; orders: number; ordersPerCustomer: number }[];
}

export async function customersReport(db: DbOrTx, { from, to, cityId, merchantId, timeZone }: Range): Promise<CustomersReport> {
  const completedAt = sql<Date>`(select min(${orderEvents.createdAt}) from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${orderEvents.toStatus} in ('DELIVERED', 'PICKED_UP'))`;
  const completedDay = sql<string>`to_char((${completedAt} at time zone ${timeZone})::date, 'YYYY-MM-DD')`;
  const placedLocal = sql`(${orders.createdAt} at time zone ${timeZone})`;

  // Toda la historia: hace falta para saber quién es nuevo, quién vuelve y quién volvió después.
  const rows = await db
    .select({
      customer: sql<string>`coalesce(${orders.customerUserId}::text, 'tel:' || ${orders.customerPhone})`,
      registered: sql<boolean>`${orders.customerUserId} is not null`,
      day: completedDay,
      weekday: sql<number>`extract(isodow from ${placedLocal})::int`.mapWith(Number),
      hour: sql<number>`extract(hour from ${placedLocal})::int`.mapWith(Number),
      categoryName: categories.name,
    })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .innerJoin(categories, eq(categories.id, merchants.categoryId))
    .where(
      and(
        inArray(orders.status, COMPLETED),
        cityId ? eq(branches.cityId, cityId) : undefined,
        merchantId ? eq(orders.merchantId, merchantId) : undefined,
      ),
    );

  const all = rows.filter((r) => r.day !== null).sort((a, b) => a.day.localeCompare(b.day));
  const inPeriod = all.filter((r) => r.day >= from && r.day <= to);

  // Días de compra de cada cliente, en orden. Incluye los posteriores al período: la retención mira
  // si los clientes nuevos del período volvieron después.
  const daysByCustomer = new Map<string, string[]>();
  for (const r of all) daysByCustomer.set(r.customer, [...(daysByCustomer.get(r.customer) ?? []), r.day]);
  const firstDay = (c: string) => daysByCustomer.get(c)![0]!;

  const perCustomer = new Map<string, { registered: boolean; orders: number; days: string[] }>();
  for (const r of inPeriod) {
    const c = perCustomer.get(r.customer) ?? { registered: r.registered, orders: 0, days: [] };
    c.orders += 1;
    c.days.push(r.day);
    perCustomer.set(r.customer, c);
  }
  const active = [...perCustomer.keys()];
  const newOnes = active.filter((c) => firstDay(c) >= from);

  const gaps: number[] = [];
  for (const c of perCustomer.values()) for (let i = 1; i < c.days.length; i++) gaps.push(daysBetween(c.days[i - 1]!, c.days[i]!));

  const split = (registered: boolean) => {
    const list = [...perCustomer.values()].filter((c) => c.registered === registered);
    return { customers: list.length, orders: list.reduce((s, c) => s + c.orders, 0) };
  };

  const buckets = [
    { label: "1 pedido", test: (n: number) => n === 1 },
    { label: "2 pedidos", test: (n: number) => n === 2 },
    { label: "3 a 4", test: (n: number) => n >= 3 && n <= 4 },
    { label: "5 o más", test: (n: number) => n >= 5 },
  ];
  const counts = [...perCustomer.values()].map((c) => c.orders);

  const months = monthsBetween(from, to).map((month) => {
    const rowsOfMonth = inPeriod.filter((r) => r.day.startsWith(month));
    const customers = new Set(rowsOfMonth.map((r) => r.customer));
    return {
      month,
      newCustomers: [...customers].filter((c) => firstDay(c).startsWith(month)).length,
      activeCustomers: customers.size,
      orders: rowsOfMonth.length,
    };
  });

  const today = localToday(timeZone);
  const cohorts = monthsBetween(from, to).map((month) => {
    const members = [...daysByCustomer.entries()].filter(([, days]) => days[0]!.startsWith(month) && days[0]! >= from && days[0]! <= to);
    return {
      month,
      customers: members.length,
      retention: RETENTION_DAYS.map((days) => {
        // Solo cuentan los clientes cuyo primer pedido ya cumplió el plazo.
        const eligible = members.filter(([, d]) => addDays(d[0]!, days) <= today);
        // Los días van en orden: volvió si su segundo pedido cae dentro del plazo.
        const returned = eligible.filter(([, d]) => d.length > 1 && d[1]! <= addDays(d[0]!, days));
        return { days, eligible: eligible.length, rate: eligible.length > 0 ? returned.length / eligible.length : null };
      }),
    };
  });

  const heat = new Map<string, number>();
  for (const r of inPeriod) heat.set(`${r.weekday}-${r.hour}`, (heat.get(`${r.weekday}-${r.hour}`) ?? 0) + 1);

  const cat = new Map<string, { customers: Set<string>; orders: number }>();
  for (const r of inPeriod) {
    const c = cat.get(r.categoryName) ?? { customers: new Set(), orders: 0 };
    c.customers.add(r.customer);
    c.orders += 1;
    cat.set(r.categoryName, c);
  }

  return {
    from,
    to,
    activeCustomers: active.length,
    newCustomers: newOnes.length,
    returningCustomers: active.length - newOnes.length,
    repeatCustomers: [...perCustomer.values()].filter((c) => c.orders >= 2).length,
    oneTimeCustomers: newOnes.filter((c) => daysByCustomer.get(c)!.length === 1).length,
    orders: inPeriod.length,
    ordersPerCustomer: active.length > 0 ? inPeriod.length / active.length : null,
    medianDaysBetweenOrders: median(gaps),
    registered: split(true),
    guests: split(false),
    frequency: buckets.map((b) => ({ label: b.label, customers: counts.filter(b.test).length })),
    months,
    cohorts,
    heatmap: [...heat.entries()].map(([k, orders]) => {
      const [weekday, hour] = k.split("-").map(Number);
      return { weekday: weekday!, hour: hour!, orders };
    }),
    byCategory: [...cat.entries()]
      .map(([name, c]) => ({ name, customers: c.customers.size, orders: c.orders, ordersPerCustomer: c.orders / c.customers.size }))
      .sort((a, b) => b.orders - a.orders),
  };
}

// ---------------------------------------------------------------- operación

export interface Durations {
  /** Minutos: mediana y percentil 90; null sin datos. */
  median: number | null;
  p90: number | null;
  count: number;
}

export interface OutcomeCounts {
  placed: number;
  accepted: number;
  completed: number;
  rejected: number;
  cancelled: number;
  expired: number;
  deliveryFailed: number;
  inProgress: number;
}

export interface OperationsReport {
  from: string;
  to: string;
  outcomes: OutcomeCounts;
  /** Tiempos de los pedidos inmediatos (los programados se preparan para la franja, no enseguida). */
  /**
   * `delivery` va de listo a entregado y se parte en dos para los envíos con repartidor:
   * `waitForCourier` (listo → el repartidor lo retira) y `trip` (retirado → entregado).
   */
  times: { acceptance: Durations; preparation: Durations; delivery: Durations; waitForCourier: Durations; trip: Durations; total: Durations };
  claims: { orders: number; rate: number | null };
  ratings: { count: number; average: number | null };
  /** Inmediatos contra programados. */
  bySchedule: { kind: "IMMEDIATE" | "SCHEDULED"; placed: number; completed: number; cancelledOrRejected: number; averageTicketMinor: number | null }[];
  byMerchant: {
    merchantId: string;
    name: string;
    placed: number;
    acceptanceRate: number | null;
    /** Rechazados + cancelados + vencidos, sobre los que llegaron. */
    lostRate: number | null;
    expired: number;
    medianAcceptanceMinutes: number | null;
    medianPreparationMinutes: number | null;
    /** De pedido a completado, en inmediatos. */
    medianTotalMinutes: number | null;
    /** De listo a retirado por el repartidor, en inmediatos con envío por la app. */
    medianWaitForCourierMinutes: number | null;
    claims: number;
    averageRating: number | null;
  }[];
}

export async function operationsReport(db: DbOrTx, { from, to, cityId, merchantId, timeZone }: Range): Promise<OperationsReport> {
  const first = (statuses: OrderStatus[]) =>
    sql`(select min(${orderEvents.createdAt}) from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${inArray(orderEvents.toStatus, statuses)})`;
  const placedAt = first([OrderStatus.PLACED]);
  const minutes = (a: SQL, b: SQL) => sql<number | null>`extract(epoch from (${b} - ${a})) / 60`.mapWith(nullableNumber);
  // El envío con repartidor del pedido: a lo sumo uno que no esté cancelado (índice único).
  const courierDelivery = (column: SQL) =>
    sql`(select ${column} from ${deliveries} where ${deliveries.orderId} = ${orders.id} and ${deliveries.status} <> 'CANCELLED' limit 1)`;
  const pickedUpAt = courierDelivery(sql`picked_up_at`);

  const filters: (SQL | undefined)[] = [
    sql`(${placedAt} at time zone ${timeZone})::date between ${from}::date and ${to}::date`,
    cityId ? eq(branches.cityId, cityId) : undefined,
    merchantId ? eq(orders.merchantId, merchantId) : undefined,
  ];

  const rows = await db
    .select({
      merchantId: merchants.id,
      merchantName: merchants.displayName,
      status: orders.status,
      delivery: sql<boolean>`${orders.fulfillmentType} = 'DELIVERY'`,
      scheduled: sql<boolean>`${orders.scheduledFor} is not null`,
      subtotalMinor: orders.subtotalMinor,
      accepted: sql<boolean>`${first([OrderStatus.ACCEPTED])} is not null`,
      acceptance: minutes(placedAt, first([OrderStatus.ACCEPTED])),
      preparation: minutes(first([OrderStatus.ACCEPTED]), first(READY)),
      delivery_: minutes(first(READY), first([OrderStatus.DELIVERED])),
      waitForCourier: minutes(first(READY), pickedUpAt),
      trip: minutes(pickedUpAt, courierDelivery(sql`delivered_at`)),
      total: minutes(placedAt, first(COMPLETED)),
      hasClaim: sql<boolean>`exists (select 1 from ${claims} where ${claims.orderId} = ${orders.id})`,
      stars: merchantRatings.stars,
    })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .leftJoin(merchantRatings, eq(merchantRatings.orderId, orders.id))
    .where(and(...filters));

  const outcomes = countOutcomes(rows);
  const immediate = rows.filter((r) => !r.scheduled);
  const completed = rows.filter((r) => COMPLETED.includes(r.status));
  const stars = rows.flatMap((r) => (r.stars === null ? [] : [r.stars]));
  const claimCount = rows.filter((r) => r.hasClaim).length;

  const bySchedule = (["IMMEDIATE", "SCHEDULED"] as const).map((kind) => {
    const list = rows.filter((r) => r.scheduled === (kind === "SCHEDULED"));
    const done = list.filter((r) => COMPLETED.includes(r.status));
    return {
      kind,
      placed: list.length,
      completed: done.length,
      cancelledOrRejected: list.filter((r) => r.status === OrderStatus.CANCELLED || r.status === OrderStatus.REJECTED).length,
      averageTicketMinor: done.length > 0 ? Math.round(done.reduce((s, r) => s + r.subtotalMinor, 0) / done.length) : null,
    };
  });

  const merchantMap = new Map<string, typeof rows>();
  for (const r of rows) merchantMap.set(r.merchantId, [...(merchantMap.get(r.merchantId) ?? []), r]);
  const byMerchant = [...merchantMap.values()]
    .map((list) => {
      const o = countOutcomes(list);
      const s = list.flatMap((r) => (r.stars === null ? [] : [r.stars]));
      return {
        merchantId: list[0]!.merchantId,
        name: list[0]!.merchantName,
        placed: o.placed,
        acceptanceRate: ratio(o.accepted, o.placed),
        lostRate: ratio(o.rejected + o.cancelled + o.expired, o.placed),
        expired: o.expired,
        medianAcceptanceMinutes: median(list.flatMap((r) => (r.acceptance === null ? [] : [r.acceptance]))),
        medianPreparationMinutes: median(list.filter((r) => !r.scheduled).flatMap((r) => (r.preparation === null ? [] : [r.preparation]))),
        medianTotalMinutes: median(list.filter((r) => !r.scheduled).flatMap((r) => (r.total === null ? [] : [r.total]))),
        medianWaitForCourierMinutes: median(
          list.filter((r) => !r.scheduled).flatMap((r) => (r.waitForCourier === null || r.waitForCourier < 0 ? [] : [r.waitForCourier])),
        ),
        claims: list.filter((r) => r.hasClaim).length,
        averageRating: s.length > 0 ? s.reduce((a, b) => a + b, 0) / s.length : null,
      };
    })
    .sort((a, b) => b.placed - a.placed);

  return {
    from,
    to,
    outcomes,
    times: {
      acceptance: durations(rows.map((r) => r.acceptance)),
      preparation: durations(immediate.map((r) => r.preparation)),
      delivery: durations(immediate.filter((r) => r.delivery).map((r) => r.delivery_)),
      waitForCourier: durations(immediate.map((r) => r.waitForCourier)),
      trip: durations(immediate.map((r) => r.trip)),
      total: durations(immediate.map((r) => r.total)),
    },
    claims: { orders: claimCount, rate: ratio(claimCount, completed.length) },
    ratings: { count: stars.length, average: stars.length > 0 ? stars.reduce((a, b) => a + b, 0) / stars.length : null },
    bySchedule,
    byMerchant,
  };
}

function countOutcomes(rows: { status: OrderStatus; accepted: boolean }[]): OutcomeCounts {
  const is = (s: OrderStatus) => rows.filter((r) => r.status === s).length;
  const completed = rows.filter((r) => COMPLETED.includes(r.status)).length;
  const rejected = is(OrderStatus.REJECTED);
  const cancelled = is(OrderStatus.CANCELLED);
  const expired = is(OrderStatus.EXPIRED);
  const deliveryFailed = is(OrderStatus.DELIVERY_FAILED);
  return {
    placed: rows.length,
    accepted: rows.filter((r) => r.accepted).length,
    completed,
    rejected,
    cancelled,
    expired,
    deliveryFailed,
    inProgress: rows.length - completed - rejected - cancelled - expired - deliveryFailed,
  };
}

// ---------------------------------------------------------------- utilidades

export function durations(values: (number | null)[]): Durations {
  const list = values.filter((v): v is number => v !== null && v >= 0);
  return { median: percentile(list, 0.5), p90: percentile(list, 0.9), count: list.length };
}

export const median = (values: number[]) => percentile(values, 0.5);

/** Percentil con interpolación lineal (como `percentile_cont`), redondeado a un decimal. */
function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const v = sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
  return Math.round(v * 10) / 10;
}

export const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

export const nullableNumber = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Meses `YYYY-MM` que toca el período, en orden. */
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); ) {
    out.push(m);
    const [y, mo] = m.split("-").map(Number);
    m = mo === 12 ? `${y! + 1}-01` : `${y}-${String(mo! + 1).padStart(2, "0")}`;
  }
  return out;
}
