import { DeliveryStatus } from "@pedilo/domain";
import { and, eq, inArray, isNotNull, sql, type AnyColumn, type SQL } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { courierProfiles, deliveries, deliveryDeclines, deliveryEvents } from "../deliveries/schema";
import { deliveryRatings } from "../ratings/schema";
import { durations, median, nullableNumber, ratio, type Durations } from "./insights";

/**
 * Métricas de los repartidores para el admin (ADR 0076). Salen de los envíos, su historial y sus
 * calificaciones; no hay tablas propias. Cada hecho se fecha el día (local) en que pasó: la
 * aceptación, la cancelación o la entrega. Las calificaciones, el día en que se dejaron.
 */

interface Range {
  from: string;
  to: string;
  cityId?: string | undefined;
  timeZone: string;
}

export interface CourierRow {
  courierId: string;
  name: string;
  /** Ofertas que aceptó en el período. */
  accepted: number;
  /** Envíos que entregó. */
  delivered: number;
  /** Entregas fallidas (no encontró a nadie, dirección mal…). */
  failed: number;
  /** Envíos que aceptó y después soltó («No puedo hacerlo»). */
  cancelled: number;
  /** Ofertas que rechazó (no penaliza; sirve para ver si las tarifas le cierran). */
  declined: number;
  /** Cancelados sobre aceptados. */
  cancelRate: number | null;
  /** Minutos (mediana): de aceptar a retirar en el comercio, y de retirar a entregar. */
  medianToPickupMinutes: number | null;
  medianTripMinutes: number | null;
  rating: { count: number; average: number | null };
}

export interface CouriersReport {
  from: string;
  to: string;
  totals: { accepted: number; delivered: number; failed: number; cancelled: number; declined: number; activeCouriers: number };
  times: {
    /** De publicada la oferta a que alguien la acepta. */
    offerToAccept: Durations;
    /** De aceptada a retirada en el comercio. */
    toPickup: Durations;
    /** De retirada a entregada. */
    trip: Durations;
  };
  rating: { count: number; average: number | null };
  byCourier: CourierRow[];
}

export async function couriersReport(db: DbOrTx, { from, to, cityId, timeZone }: Range): Promise<CouriersReport> {
  const inPeriod = (column: SQL | AnyColumn) =>
    sql`(${column} at time zone ${timeZone})::date between ${from}::date and ${to}::date`;
  const city = cityId ? eq(deliveries.cityId, cityId) : undefined;
  const minutes = (a: SQL | AnyColumn, b: SQL | AnyColumn) =>
    sql<number | null>`extract(epoch from (${b} - ${a})) / 60`.mapWith(nullableNumber);

  // Aceptaciones, cancelaciones del repartidor y resultados de la entrega, por quién los hizo.
  const events = await db
    .select({ courierId: deliveryEvents.courierId, toStatus: deliveryEvents.toStatus })
    .from(deliveryEvents)
    .innerJoin(deliveries, eq(deliveries.id, deliveryEvents.deliveryId))
    .where(
      and(
        isNotNull(deliveryEvents.courierId),
        inArray(deliveryEvents.toStatus, [DeliveryStatus.ASSIGNED, DeliveryStatus.COURIER_CANCELLED, DeliveryStatus.DELIVERED, DeliveryStatus.DELIVERY_FAILED]),
        inPeriod(deliveryEvents.createdAt),
        city,
      ),
    );

  const declines = await db
    .select({ courierId: deliveryDeclines.courierId })
    .from(deliveryDeclines)
    .innerJoin(deliveries, eq(deliveries.id, deliveryDeclines.deliveryId))
    .where(and(inPeriod(deliveryDeclines.createdAt), city));

  // Tiempos de los envíos entregados en el período.
  const done = await db
    .select({
      courierId: deliveries.courierId,
      toPickup: minutes(deliveries.assignedAt, deliveries.pickedUpAt),
      trip: minutes(deliveries.pickedUpAt, deliveries.deliveredAt),
    })
    .from(deliveries)
    .where(and(eq(deliveries.status, DeliveryStatus.DELIVERED), inPeriod(deliveries.deliveredAt), city));

  // De la primera publicación a la primera aceptación, de los envíos aceptados en el período.
  const firstEvent = (status: DeliveryStatus) =>
    sql`(select min(${deliveryEvents.createdAt}) from ${deliveryEvents} where ${deliveryEvents.deliveryId} = ${deliveries.id} and ${deliveryEvents.toStatus} = ${status})`;
  const offers = await db
    .select({ wait: minutes(firstEvent(DeliveryStatus.OFFERED), firstEvent(DeliveryStatus.ASSIGNED)) })
    .from(deliveries)
    .where(and(inPeriod(firstEvent(DeliveryStatus.ASSIGNED)), city));

  const ratings = await db
    .select({ courierId: deliveryRatings.courierId, stars: deliveryRatings.stars })
    .from(deliveryRatings)
    .innerJoin(deliveries, eq(deliveries.id, deliveryRatings.deliveryId))
    .where(and(inArray(deliveryRatings.kind, ["COURIER_BY_CUSTOMER", "COURIER_BY_MERCHANT"]), inPeriod(deliveryRatings.createdAt), city));

  const ids = new Set<string>([
    ...events.map((e) => e.courierId!),
    ...declines.map((d) => d.courierId),
    ...done.flatMap((d) => (d.courierId ? [d.courierId] : [])),
    ...ratings.map((r) => r.courierId),
  ]);
  const names = new Map<string, string>();
  if (ids.size > 0) {
    const rows = await db
      .select({ id: courierProfiles.id, name: courierProfiles.displayName })
      .from(courierProfiles)
      .where(inArray(courierProfiles.id, [...ids]));
    for (const r of rows) names.set(r.id, r.name);
  }

  const count = (courierId: string | null, status: DeliveryStatus) =>
    events.filter((e) => (courierId === null || e.courierId === courierId) && e.toStatus === status).length;
  const average = (stars: number[]) => (stars.length > 0 ? stars.reduce((a, b) => a + b, 0) / stars.length : null);
  const positive = (values: (number | null)[]) => values.filter((v): v is number => v !== null && v >= 0);

  const byCourier: CourierRow[] = [...ids]
    .map((id) => {
      const accepted = count(id, DeliveryStatus.ASSIGNED);
      const cancelled = count(id, DeliveryStatus.COURIER_CANCELLED);
      const mine = done.filter((d) => d.courierId === id);
      const stars = ratings.filter((r) => r.courierId === id).map((r) => r.stars);
      return {
        courierId: id,
        name: names.get(id) ?? "—",
        accepted,
        delivered: count(id, DeliveryStatus.DELIVERED),
        failed: count(id, DeliveryStatus.DELIVERY_FAILED),
        cancelled,
        declined: declines.filter((d) => d.courierId === id).length,
        cancelRate: ratio(cancelled, accepted),
        medianToPickupMinutes: median(positive(mine.map((d) => d.toPickup))),
        medianTripMinutes: median(positive(mine.map((d) => d.trip))),
        rating: { count: stars.length, average: average(stars) },
      };
    })
    .sort((a, b) => b.delivered - a.delivered || b.accepted - a.accepted);

  const allStars = ratings.map((r) => r.stars);
  return {
    from,
    to,
    totals: {
      accepted: count(null, DeliveryStatus.ASSIGNED),
      delivered: count(null, DeliveryStatus.DELIVERED),
      failed: count(null, DeliveryStatus.DELIVERY_FAILED),
      cancelled: count(null, DeliveryStatus.COURIER_CANCELLED),
      declined: declines.length,
      activeCouriers: new Set(events.map((e) => e.courierId)).size,
    },
    times: {
      offerToAccept: durations(offers.map((o) => o.wait)),
      toPickup: durations(done.map((d) => d.toPickup)),
      trip: durations(done.map((d) => d.trip)),
    },
    rating: { count: allStars.length, average: average(allStars) },
    byCourier,
  };
}
