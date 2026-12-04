import { OrderStatus } from "@pedilo/domain";
import { eq } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { analyticsEnabled, track } from "../../lib/analytics";
import { customerProfiles } from "../identity/schema";
import { cities } from "../geography/schema";
import { branches } from "../merchants/schema";
import type { OrderRow } from "./schema";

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
): Promise<void> {
  if (!analyticsEnabled() || !row.customerUserId) return;
  const tracked = to === OrderStatus.PLACED || DELIVERED.includes(to) || DROPPED.includes(to);
  if (!tracked) return;

  const [ctx] = await db
    .select({ citySlug: cities.slug, optOut: customerProfiles.analyticsOptOut })
    .from(branches)
    .innerJoin(cities, eq(cities.id, branches.cityId))
    .leftJoin(customerProfiles, eq(customerProfiles.userId, row.customerUserId))
    .where(eq(branches.id, row.branchId));
  if (ctx?.optOut) return;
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
  } else {
    track(row.customerUserId, "order_cancelled", { ...base, status: to, actor: actorType, from_status: from ?? "NONE" });
  }
}
