import type { DeliveryRatingKind } from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { check, index, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { courierProfiles, deliveries } from "../deliveries/schema";
import { merchants } from "../merchants/schema";

/**
 * Calificación de un comercio por quien hizo el pedido (SPEC §11.3, ADR 0031). Una por pedido. El
 * comentario lo ven el comercio y Pedilo, no los demás clientes. `order_id` es un dato (el pedido es
 * de otro módulo); `order_code` se copia para mostrarlo en el panel.
 */
export const merchantRatings = pgTable(
  "merchant_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull(),
    orderCode: text("order_code").notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    customerUserId: uuid("customer_user_id").notNull(),
    stars: smallint("stars").notNull(),
    comment: text("comment"),
    commentHiddenAt: timestamp("comment_hidden_at", { withTimezone: true }),
    commentHiddenBy: uuid("comment_hidden_by"),
    commentModerationReason: text("comment_moderation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("merchant_ratings_order_unique").on(t.orderId),
    index("merchant_ratings_merchant_idx").on(t.merchantId, t.createdAt),
    check("merchant_ratings_stars_check", sql`${t.stars} BETWEEN 1 AND 5`),
    check("merchant_ratings_comment_check", sql`${t.comment} IS NULL OR char_length(${t.comment}) <= 500`),
  ],
);

/**
 * Calificaciones del reparto (SPEC §11.3, ADR 0044): al repartidor (por el cliente y por el comercio)
 * y del retiro en el comercio (por el repartidor). Una de cada tipo por reparto. `reference` se copia
 * para mostrarla (el código del pedido o la referencia del envío).
 */
export const deliveryRatings = pgTable(
  "delivery_ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    kind: text("kind").$type<DeliveryRatingKind>().notNull(),
    courierId: uuid("courier_id")
      .notNull()
      .references(() => courierProfiles.id, { onDelete: "cascade" }),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    raterUserId: uuid("rater_user_id"),
    reference: text("reference").notNull(),
    stars: smallint("stars").notNull(),
    comment: text("comment"),
    commentHiddenAt: timestamp("comment_hidden_at", { withTimezone: true }),
    commentHiddenBy: uuid("comment_hidden_by"),
    commentModerationReason: text("comment_moderation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("delivery_ratings_delivery_kind_unique").on(t.deliveryId, t.kind),
    index("delivery_ratings_courier_idx").on(t.courierId, t.createdAt),
    index("delivery_ratings_merchant_idx").on(t.merchantId, t.createdAt),
    check("delivery_ratings_kind_check", sql`${t.kind} IN ('COURIER_BY_CUSTOMER', 'COURIER_BY_MERCHANT', 'PICKUP_BY_COURIER')`),
    check("delivery_ratings_stars_check", sql`${t.stars} BETWEEN 1 AND 5`),
    check("delivery_ratings_comment_check", sql`${t.comment} IS NULL OR char_length(${t.comment}) <= 500`),
  ],
);

export type MerchantRatingRow = typeof merchantRatings.$inferSelect;
