import { OrderStatus } from "@pedilo/domain";
import { type AnyColumn, and, eq, exists, inArray, min, ne, sql, type SQL } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { groupBy } from "../../lib/group-by";
import { categories } from "../catalog/schema";
import { claims } from "../claims/schema";
import { deliveries } from "../deliveries/schema";
import { branches, merchants } from "../merchants/schema";
import { orderEvents, orders } from "../orders/schema";
import { merchantRatings } from "../ratings/schema";
import { localDayBetween } from "./range";
import { addDays, daysBetween, localToday, ofMerchant } from "./sales";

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

/** Marca del cliente que ya había comprado antes del primer mes del período: alcanza con saber que fue antes. */
const EARLIER = "0000-00-00";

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
  // Desde el primer día del mes: los nuevos por mes cuentan el mes entero aunque el período empiece después.
  const start = sql`(${`${from.slice(0, 7)}-01`}::date::timestamp at time zone ${timeZone})`;
  const completed = db
    .select({ orderId: orderEvents.orderId, at: min(orderEvents.createdAt).as("completed_at") })
    .from(orderEvents)
    .where(and(inArray(orderEvents.toStatus, COMPLETED), sql`${orderEvents.createdAt} >= ${start}`, ofMerchant(db, merchantId)))
    .groupBy(orderEvents.orderId)
    .as("completed");
  const completedDay = sql<string>`to_char((${completed.at} at time zone ${timeZone})::date, 'YYYY-MM-DD')`;
  const placedLocal = sql`(${orders.createdAt} at time zone ${timeZone})`;

  // Hasta hoy, no hasta el fin del período: hace falta para saber quién volvió después.
  const rows = await db
    .select({
      customer: sql<string>`coalesce(${orders.customerUserId}::text, 'tel:' || ${orders.customerPhone})`,
      registered: sql<boolean>`${orders.customerUserId} is not null`,
      day: completedDay,
      weekday: sql<number>`extract(isodow from ${placedLocal})::int`.mapWith(Number),
      hour: sql<number>`extract(hour from ${placedLocal})::int`.mapWith(Number),
      categoryName: categories.name,
    })
    .from(completed)
    .innerJoin(orders, eq(orders.id, completed.orderId))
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

  const all = rows.sort((a, b) => a.day.localeCompare(b.day));
  const inPeriod = all.filter((r) => r.day >= from && r.day <= to);

  // Días de compra de cada cliente, en orden. Incluye los posteriores al período: la retención mira
  // si los clientes nuevos del período volvieron después.
  const daysByCustomer = new Map<string, string[]>();
  for (const c of await boughtBefore(db, [...new Set(all.map((r) => r.customer))], start, { cityId, merchantId })) daysByCustomer.set(c, [EARLIER]);
  for (const r of all) {
    const days = daysByCustomer.get(r.customer);
    if (days) days.push(r.day);
    else daysByCustomer.set(r.customer, [r.day]);
  }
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

const GUEST = "tel:";

/** De estos clientes, los que ya tenían un pedido completado antes de `start`. Busca de a un cliente, sin recorrer toda la historia. */
async function boughtBefore(db: DbOrTx, customers: string[], start: SQL, { cityId, merchantId }: Pick<Range, "cityId" | "merchantId">): Promise<string[]> {
  const guests = customers.filter((c) => c.startsWith(GUEST)).map((c) => c.slice(GUEST.length));
  const registered = customers.filter((c) => !c.startsWith(GUEST));
  const find = async (values: string[], sameCustomer: SQL) => {
    if (values.length === 0) return [];
    const candidates = sql`jsonb_array_elements_text(${JSON.stringify(values)}::jsonb) as candidate(value)`;
    const earlier = db
      .select({ one: sql`1` })
      .from(orders)
      .innerJoin(orderEvents, eq(orderEvents.orderId, orders.id))
      .innerJoin(branches, eq(branches.id, orders.branchId))
      .where(
        and(
          sameCustomer,
          inArray(orders.status, COMPLETED),
          inArray(orderEvents.toStatus, COMPLETED),
          sql`${orderEvents.createdAt} < ${start}`,
          cityId ? eq(branches.cityId, cityId) : undefined,
          merchantId ? eq(orders.merchantId, merchantId) : undefined,
        ),
      );
    return (await db.select({ value: sql<string>`candidate.value` }).from(candidates).where(exists(earlier))).map((r) => r.value);
  };
  const [users, phones] = await Promise.all([
    find(registered, sql`${orders.customerUserId} = candidate.value::uuid`),
    find(guests, sql`${orders.customerUserId} is null and ${orders.customerPhone} = candidate.value`),
  ]);
  return [...users, ...phones.map((p) => GUEST + p)];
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
  // La primera vez que cada pedido pasó por cada estado, en una sola pasada por sus eventos y solo
  // de los pedidos que llegaron en el período.
  const first = (statuses: OrderStatus[]) => sql<Date | null>`min(${orderEvents.createdAt}) filter (where ${inArray(orderEvents.toStatus, statuses)})`;
  const arrived = db
    .select({ orderId: orderEvents.orderId })
    .from(orderEvents)
    .where(and(eq(orderEvents.toStatus, OrderStatus.PLACED), localDayBetween(orderEvents.createdAt, from, to, timeZone), ofMerchant(db, merchantId)));
  const steps = db
    .select({
      orderId: orderEvents.orderId,
      placed: first([OrderStatus.PLACED]).as("placed_at"),
      accepted: first([OrderStatus.ACCEPTED]).as("accepted_at"),
      ready: first(READY).as("ready_at"),
      delivered: first([OrderStatus.DELIVERED]).as("delivered_event_at"),
      completed: first(COMPLETED).as("completed_at"),
    })
    .from(orderEvents)
    .where(inArray(orderEvents.orderId, arrived))
    .groupBy(orderEvents.orderId)
    .as("steps");
  const minutes = (a: SQL.Aliased | AnyColumn, b: SQL.Aliased | AnyColumn) => sql<number | null>`extract(epoch from (${b} - ${a})) / 60`.mapWith(nullableNumber);

  const filters: (SQL | undefined)[] = [
    localDayBetween(steps.placed, from, to, timeZone),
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
      accepted: sql<boolean>`${steps.accepted} is not null`,
      acceptance: minutes(steps.placed, steps.accepted),
      preparation: minutes(steps.accepted, steps.ready),
      delivery_: minutes(steps.ready, steps.delivered),
      waitForCourier: minutes(steps.ready, deliveries.pickedUpAt),
      trip: minutes(deliveries.pickedUpAt, deliveries.deliveredAt),
      total: minutes(steps.placed, steps.completed),
      hasClaim: sql<boolean>`${claims.id} is not null`,
      stars: merchantRatings.stars,
    })
    .from(steps)
    .innerJoin(orders, eq(orders.id, steps.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    // Una fila por pedido como mucho: hay un solo reclamo, una sola calificación y un solo envío sin cancelar (índices únicos).
    .leftJoin(claims, eq(claims.orderId, orders.id))
    .leftJoin(deliveries, and(eq(deliveries.orderId, orders.id), ne(deliveries.status, "CANCELLED")))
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

  const merchantMap = groupBy(rows, (r) => r.merchantId);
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
    .sort((a, b) => b.placed - a.placed || a.name.localeCompare(b.name, "es"));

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
