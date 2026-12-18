import type { DiscountType, PlatformBenefit, PlatformPromotionKind, PromotionKind } from "@pedilo/domain";

/** Revisión de la imagen propia de una promo (ADR 0103). */
export const PromotionImageStatus = { IN_REVIEW: "IN_REVIEW", APPROVED: "APPROVED", REJECTED: "REJECTED" } as const;
export type PromotionImageStatus = (typeof PromotionImageStatus)[keyof typeof PromotionImageStatus];
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { timestamps } from "../../lib/timestamps";
// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { cities } from "../geography/schema";
import { products } from "../menu/schema";
import { merchants } from "../merchants/schema";

/**
 * Promociones del comercio (SPEC §12.4, ADR 0030): ofertas automáticas y cupones con código. Las
 * paga el comercio. No son acumulables: el pedido lleva el mayor descuento.
 */
export const promotions = pgTable(
  "promotions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    kind: text("kind").$type<PromotionKind>().notNull(),
    /** Solo cupones: el código que escribe el cliente (mayúsculas, sin espacios). */
    code: text("code"),
    /** Lo que ve el cliente: «20% en pizzas», «Martes de empanadas». */
    title: text("title").notNull(),
    discountType: text("discount_type").$type<DiscountType>().notNull(),
    /** Porcentaje (1–90), monto en centavos o, en N×M, cuántas lleva (N, 2–10). */
    value: integer("value").notNull(),
    /** Solo N×M: cuántas paga (M, de 1 a N − 1). */
    payQuantity: integer("pay_quantity"),
    /** Todo el menú, o solo los productos de `promotion_products`. */
    allProducts: boolean("all_products").notNull().default(true),
    minSubtotalMinor: integer("min_subtotal_minor").notNull().default(0),
    /** Tope del descuento de un porcentaje (centavos). */
    maxDiscountMinor: integer("max_discount_minor"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    /** Cupo total de usos; null = sin límite. */
    maxRedemptions: integer("max_redemptions"),
    /** Usos por cliente; null = sin límite. Los cupones vienen con 1. */
    perCustomerLimit: integer("per_customer_limit"),
    /** Usos vigentes (sin contar los de pedidos cancelados). Sube y baja en la misma transacción. */
    redemptionsCount: integer("redemptions_count").notNull().default(0),
    active: boolean("active").notNull().default(true),
    /**
     * Imagen propia para la tarjeta del inicio (ADR 0103): 2:1, la diseña el comercio. Voyya la
     * revisa antes de mostrarla; el descuento lo sigue poniendo la app encima, en la franja de abajo.
     */
    imagePath: text("image_path"),
    imageStatus: text("image_status").$type<PromotionImageStatus>(),
    /** Motivo concreto del último rechazo de la imagen. */
    imageRejectionReason: text("image_rejection_reason"),
    imageSubmittedAt: timestamp("image_submitted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("promotions_merchant_idx").on(t.merchantId, t.active),
    index("promotions_image_review_idx").on(t.imageStatus, t.imageSubmittedAt).where(sql`${t.imageStatus} IS NOT NULL`),
    check("promotions_image_status_check", sql`(${t.imagePath} IS NULL) = (${t.imageStatus} IS NULL) AND (${t.imageStatus} IS NULL OR ${t.imageStatus} IN ('IN_REVIEW', 'APPROVED', 'REJECTED'))`),
    check("promotions_image_rejected_check", sql`${t.imageStatus} IS DISTINCT FROM 'REJECTED' OR ${t.imageRejectionReason} IS NOT NULL`),
    uniqueIndex("promotions_code_unique").on(t.merchantId, t.code).where(sql`${t.code} IS NOT NULL`),
    check("promotions_kind_check", sql`${t.kind} IN ('OFFER', 'COUPON')`),
    check("promotions_code_check", sql`(${t.kind} = 'COUPON') = (${t.code} IS NOT NULL)`),
    check("promotions_discount_type_check", sql`${t.discountType} IN ('PERCENT', 'FIXED', 'NXM', 'FREE_DELIVERY')`),
    check(
      "promotions_value_check",
      sql`(${t.discountType} = 'PERCENT' AND ${t.value} BETWEEN 1 AND 90 AND ${t.payQuantity} IS NULL) OR (${t.discountType} = 'FIXED' AND ${t.value} > 0 AND ${t.payQuantity} IS NULL) OR (${t.discountType} = 'NXM' AND ${t.value} BETWEEN 2 AND 10 AND ${t.payQuantity} BETWEEN 1 AND ${t.value} - 1) OR (${t.discountType} = 'FREE_DELIVERY' AND ${t.value} = 0 AND ${t.payQuantity} IS NULL)`,
    ),
    check("promotions_limits_check", sql`${t.minSubtotalMinor} >= 0 AND (${t.maxDiscountMinor} IS NULL OR ${t.maxDiscountMinor} > 0)`),
    check(
      "promotions_redemptions_check",
      sql`${t.redemptionsCount} >= 0 AND (${t.maxRedemptions} IS NULL OR ${t.maxRedemptions} > 0) AND (${t.perCustomerLimit} IS NULL OR ${t.perCustomerLimit} > 0)`,
    ),
    check("promotions_dates_check", sql`${t.endsAt} IS NULL OR ${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * Impresiones y clics por día de las ofertas en la home de la app (un registro por promo y día,
 * hora de Argentina), como `ad_banner_stats` para los banners.
 */
export const promotionOfferStats = pgTable(
  "promotion_offer_stats",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.day] })],
);

/** Productos de una promo que no es para todo el menú. */
export const promotionProducts = pgTable(
  "promotion_products",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.productId] })],
);

/**
 * Cada uso de una promo en un pedido. `REVERSED` si el pedido se canceló, se rechazó o venció: el uso
 * vuelve al cupo. `order_id` es un dato (el pedido es de otro módulo).
 */
export const promotionRedemptions = pgTable(
  "promotion_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").notNull(),
    customerUserId: uuid("customer_user_id"),
    discountMinor: integer("discount_minor").notNull(),
    status: text("status").$type<"APPLIED" | "REVERSED">().notNull().default("APPLIED"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("promotion_redemptions_order_unique").on(t.orderId),
    index("promotion_redemptions_customer_idx").on(t.promotionId, t.customerUserId),
    check("promotion_redemptions_status_check", sql`${t.status} IN ('APPLIED', 'REVERSED')`),
    check("promotion_redemptions_discount_check", sql`${t.discountMinor} > 0`),
  ],
);

/**
 * Promos de Voyya (ADR 0047): las paga Voyya y se suman a la del comercio. Al comercio se le
 * acredita el descuento en la liquidación semanal. Una por pedido.
 */
export const platformPromotions = pgTable(
  "platform_promotions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").$type<PlatformPromotionKind>().notNull(),
    /** Solo cupones: código único en todo Voyya (mayúsculas, sin espacios). */
    code: text("code"),
    title: text("title").notNull(),
    benefit: text("benefit").$type<PlatformBenefit>().notNull(),
    /** Porcentaje (1–90), monto en centavos o 0 en envío gratis. */
    value: integer("value").notNull(),
    minSubtotalMinor: integer("min_subtotal_minor").notNull().default(0),
    maxDiscountMinor: integer("max_discount_minor"),
    /** Todas las ciudades, o las de `platform_promotion_cities`. */
    allCities: boolean("all_cities").notNull().default(true),
    /** Todos los comercios, o los de `platform_promotion_merchants`. */
    allMerchants: boolean("all_merchants").notNull().default(true),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    maxRedemptions: integer("max_redemptions"),
    /** Usos por cliente; la de bienvenida y los cupones vienen con 1. */
    perCustomerLimit: integer("per_customer_limit"),
    redemptionsCount: integer("redemptions_count").notNull().default(0),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("platform_promotions_code_unique").on(t.code).where(sql`${t.code} IS NOT NULL`),
    check("platform_promotions_kind_check", sql`${t.kind} IN ('AUTO', 'COUPON', 'WELCOME')`),
    check("platform_promotions_code_check", sql`(${t.kind} = 'COUPON') = (${t.code} IS NOT NULL)`),
    check(
      "platform_promotions_value_check",
      sql`(${t.benefit} = 'PERCENT' AND ${t.value} BETWEEN 1 AND 90) OR (${t.benefit} = 'FIXED' AND ${t.value} > 0) OR (${t.benefit} = 'FREE_DELIVERY' AND ${t.value} = 0)`,
    ),
    check("platform_promotions_limits_check", sql`${t.minSubtotalMinor} >= 0 AND (${t.maxDiscountMinor} IS NULL OR ${t.maxDiscountMinor} > 0)`),
    check(
      "platform_promotions_redemptions_check",
      sql`${t.redemptionsCount} >= 0 AND (${t.maxRedemptions} IS NULL OR ${t.maxRedemptions} > 0) AND (${t.perCustomerLimit} IS NULL OR ${t.perCustomerLimit} > 0)`,
    ),
    check("platform_promotions_dates_check", sql`${t.endsAt} IS NULL OR ${t.endsAt} > ${t.startsAt}`),
  ],
);

export const platformPromotionCities = pgTable(
  "platform_promotion_cities",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => platformPromotions.id, { onDelete: "cascade" }),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.cityId] })],
);

export const platformPromotionMerchants = pgTable(
  "platform_promotion_merchants",
  {
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => platformPromotions.id, { onDelete: "cascade" }),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.promotionId, t.merchantId] })],
);

/** Usos de las promos de Voyya; igual que los del comercio (vuelven al cupo si el pedido no sigue). */
export const platformPromotionRedemptions = pgTable(
  "platform_promotion_redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => platformPromotions.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").notNull(),
    customerUserId: uuid("customer_user_id"),
    discountMinor: integer("discount_minor").notNull(),
    status: text("status").$type<"APPLIED" | "REVERSED">().notNull().default("APPLIED"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("platform_promotion_redemptions_order_unique").on(t.orderId),
    index("platform_promotion_redemptions_customer_idx").on(t.promotionId, t.customerUserId),
    check("platform_promotion_redemptions_status_check", sql`${t.status} IN ('APPLIED', 'REVERSED')`),
    check("platform_promotion_redemptions_discount_check", sql`${t.discountMinor} > 0`),
  ],
);

export type PlatformPromotionRow = typeof platformPromotions.$inferSelect;
export type PromotionRow = typeof promotions.$inferSelect;
export type PromotionRedemptionRow = typeof promotionRedemptions.$inferSelect;
