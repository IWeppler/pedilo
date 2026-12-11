import { OrderStatus } from "@pedilo/domain";
import { asc, eq } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { analyticsEnabled, track } from "../../lib/analytics";
import { customerProfiles } from "../identity/schema";
import { cities } from "../geography/schema";
import { branches } from "../merchants/schema";
import { orderEvents, type OrderRow } from "./schema";
import { getUsagePreference } from "../identity/usage-preferences";

/**
 * Eventos de pedidos para el embudo y los tiempos (backlog 19.3, ADR 0062). Solo si el pedido es de
 * una cuenta que no pidió «No compartir datos de uso». Se llama dentro de la transacción del cambio
 * de estado; si después se deshace (raro), el evento ya salió: es analítica, no contabilidad.
 */
const DELIVERED: readonly OrderStatus[] = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
const DROPPED: readonly OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.REJECTED,
  OrderStatus.EXPIRED,
  OrderStatus.DELIVERY_FAILED,
];

export async function trackOrderStatus(
  db: DbOrTx,
  row: OrderRow,
  from: OrderStatus | null,
  to: OrderStatus,
  actorType: string,
  at: Date,
  actorUserId: string | null = null,
): Promise<void> {
  if (!analyticsEnabled()) return;
  // Admin actions are deliberately excluded from merchant usage analytics.
  if (actorType === "MERCHANT" && actorUserId && from && !(await getUsagePreference(db, actorUserId, "merchant")).optOut) {
    track(actorUserId, "merchant_order_transitioned", { merchant_id: row.merchantId, order_id: row.id, from_status: from, status: to }, "merchant");
  }
  if (!row.customerUserId) return;

  const [ctx] = await db
    .select({ citySlug: cities.slug, optOut: customerProfiles.analyticsOptOut })
    .from(branches)
    .innerJoin(cities, eq(cities.id, branches.cityId))
    .leftJoin(customerProfiles, eq(customerProfiles.userId, row.customerUserId))
    .where(eq(branches.id, row.branchId));
  if (!ctx || ctx.optOut !== false) return;
  const base = { order_id: row.id, merchant_id: row.merchantId, merchant_slug: row.merchantSlug, city_slug: ctx?.citySlug ?? null };

  if (to === OrderStatus.PLACED) {
    track(row.customerUserId, "order_placed", {
      ...base,
      payment_method: row.paymentMethod,
      fulfillment: row.fulfillmentType,
      total_minor: row.totalMinor,
      scheduled: row.scheduledFor !== null,
      seconds_to_place: Math.max(0, Math.round((at.getTime() - row.createdAt.getTime()) / 1000)),
    });
  } else if (DELIVERED.includes(to)) {
    track(row.customerUserId, "order_delivered", {
      ...base,
      fulfillment: row.fulfillmentType,
      total_minor: row.totalMinor,
      minutes_total: Math.max(0, Math.round((at.getTime() - row.createdAt.getTime()) / 60_000)),
    });
  } else if (DROPPED.includes(to)) {
    track(row.customerUserId, "order_cancelled", { ...base, status: to, actor: actorType, from_status: from ?? "NONE" });
  }
  // The initial PLACED event already covers creation. Subsequent states add operational times.
  if (from && to !== OrderStatus.PLACED) {
    const history = await db.select({ status: orderEvents.toStatus, at: orderEvents.createdAt })
      .from(orderEvents).where(eq(orderEvents.orderId, row.id)).orderBy(asc(orderEvents.createdAt));
    const previous = history.filter((event) => event.status === from && event.at <= at).at(-1);
    const placed = history.find((event) => event.status === OrderStatus.PLACED);
    const minutes = (start: Date) => Math.max(0, (at.getTime() - start.getTime()) / 60_000);
    const accepted = history.find((event) => event.status === OrderStatus.ACCEPTED);
    const ready = history.find((event) => event.status === OrderStatus.READY);
    track(row.customerUserId, "order_progressed", { ...base, status: to, from_status: from,
      fulfillment: row.fulfillmentType, scheduled: row.scheduledFor !== null,
      minutes_in_previous_status: minutes(previous?.at ?? row.createdAt),
      minutes_since_placed: placed ? minutes(placed.at) : null,
      minutes_acceptance: to === OrderStatus.ACCEPTED && placed ? minutes(placed.at) : null,
      minutes_preparation: to === OrderStatus.READY && accepted ? minutes(accepted.at) : null,
      minutes_delivery: to === OrderStatus.DELIVERED && ready ? minutes(ready.at) : null });
  }
}
