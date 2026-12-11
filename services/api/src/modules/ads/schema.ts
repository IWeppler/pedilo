import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, primaryKey, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { timestamps } from "../../lib/timestamps";
// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { cities } from "../geography/schema";
import { merchants } from "../merchants/schema";

export const AdBannerStatus = { DRAFT: "DRAFT", IN_REVIEW: "IN_REVIEW", APPROVED: "APPROVED", REJECTED: "REJECTED" } as const;
export type AdBannerStatus = (typeof AdBannerStatus)[keyof typeof AdBannerStatus];

/**
 * Banners de los comercios (ADR 0048): se muestran en la home de la app de una ciudad, con la
 * etiqueta «Publicidad». Pasan por moderación; «programado», «activo» y «finalizado» salen de las
 * fechas. Aprobado, el contenido no se cambia (solo pausar). Se cobra al aprobarse, en la liquidación.
 */
export const adBanners = pgTable(
  "ad_banners",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id, { onDelete: "restrict" }),
    /** Texto alternativo y referencia interna (lo leen los lectores de pantalla). */
    title: text("title").notNull(),
    imagePath: text("image_path"),
    status: text("status").$type<AdBannerStatus>().notNull().default("DRAFT"),
    /** Motivo concreto del último rechazo («La imagen tiene texto ilegible…»). */
    rejectionReason: text("rejection_reason"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** Precio cotizado al enviarlo (días × tarifa); se cobra al aprobarse. */
    priceMinor: integer("price_minor").notNull().default(0),
    /** Pausado por el comercio: deja de verse, no se devuelve el cobro. */
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("ad_banners_city_idx").on(t.cityId, t.status, t.endsAt),
    index("ad_banners_merchant_idx").on(t.merchantId, t.createdAt),
    check("ad_banners_status_check", sql`${t.status} IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED')`),
    check("ad_banners_dates_check", sql`${t.endsAt} > ${t.startsAt}`),
    check("ad_banners_price_check", sql`${t.priceMinor} >= 0`),
    check("ad_banners_rejected_check", sql`${t.status} <> 'REJECTED' OR ${t.rejectionReason} IS NOT NULL`),
  ],
);

/** Historial de moderación: envíos, aprobaciones, rechazos con motivo, pausas. */
export const adBannerEvents = pgTable(
  "ad_banner_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bannerId: uuid("banner_id")
      .notNull()
      .references(() => adBanners.id, { onDelete: "cascade" }),
    action: text("action").$type<"CREATED" | "EDITED" | "SUBMITTED" | "APPROVED" | "REJECTED" | "PAUSED" | "RESUMED">().notNull(),
    reason: text("reason"),
    actorUserId: uuid("actor_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ad_banner_events_banner_idx").on(t.bannerId, t.createdAt)],
);

/** Impresiones y clics por día (contadores; un registro por banner y día). */
export const adBannerStats = pgTable(
  "ad_banner_stats",
  {
    bannerId: uuid("banner_id")
      .notNull()
      .references(() => adBanners.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bannerId, t.day] })],
);

/**
 * Configuración de la publicidad (ADR 0048), editable desde el admin: una sola fila (id = 1).
 * La tarifa vigente se copia en cada banner al enviarlo a revisión; cambiarla no toca los ya cotizados.
 */
export const adSettings = pgTable(
  "ad_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** Precio de un día de banner, en centavos. */
    bannerDailyMinor: integer("banner_daily_minor").notNull(),
    /** Cuántos banners aprobados puede haber a la vez en una ciudad. */
    maxBannersPerCity: integer("max_banners_per_city").notNull(),
    /** Precio de un día de «Destacado» en la lista de comercios (ADR 0073), en centavos. */
    featuredDailyMinor: integer("featured_daily_minor").notNull().default(150_000),
    /** Cuántos comercios destacados puede haber a la vez en una ciudad: los primeros lugares de la lista. */
    maxFeaturedPerCity: integer("max_featured_per_city").notNull().default(2),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("ad_settings_single_row_check", sql`${t.id} = 1`),
    check("ad_settings_values_check", sql`${t.bannerDailyMinor} >= 0 AND ${t.maxBannersPerCity} BETWEEN 1 AND 50`),
    check("ad_settings_featured_check", sql`${t.featuredDailyMinor} >= 0 AND ${t.maxFeaturedPerCity} BETWEEN 1 AND 5`),
  ],
);

/**
 * «Destacado» (ADR 0073): un comercio va en los primeros lugares de la lista de su ciudad, con la
 * etiqueta «Publicidad», entre dos fechas. Lo carga el admin; se cobra al crearlo, en la
 * liquidación (como los banners). Cancelarlo lo saca de la lista y no devuelve el cobro.
 * Un comercio cerrado no se muestra destacado.
 */
export const featuredPlacements = pgTable(
  "featured_placements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** Días × tarifa vigente al crearlo. */
    priceMinor: integer("price_minor").notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("featured_placements_city_idx").on(t.cityId, t.endsAt),
    check("featured_placements_dates_check", sql`${t.endsAt} > ${t.startsAt}`),
    check("featured_placements_price_check", sql`${t.priceMinor} >= 0`),
  ],
);

export type AdBannerRow = typeof adBanners.$inferSelect;
export type FeaturedPlacementRow = typeof featuredPlacements.$inferSelect;
