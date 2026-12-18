import type { DaypartKey } from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { timestamps } from "../../lib/timestamps";
// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { cities } from "../geography/schema";

/**
 * Campañas del inicio (ADR 0104): una colección temática por ciudad (el clásico, San Valentín, la
 * fiesta del pueblo) que Voyya programa desde el admin. Aparece sola entre sus fechas y en su franja,
 * y se va sola; no hace falta publicar la app. No es un descuento: es ayudar a encontrar algo para
 * la ocasión. Los productos salen de los elegidos a mano y de los tipos de comida.
 */
export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id, { onDelete: "restrict" }),
    /** Nombre interno («San Valentín 2027»). */
    name: text("name").notNull(),
    /** Lo que ve el cliente: «Una noche para dos». */
    title: text("title").notNull(),
    subtitle: text("subtitle"),
    imagePath: text("image_path"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** Franja diaria en minutos (hora de la ciudad); null = todo el día. */
    dailyFromMinute: integer("daily_from_minute"),
    dailyToMinute: integer("daily_to_minute"),
    /** 0 = domingo. Vacío = todos los días. */
    weekdays: integer("weekdays").array().notNull().default(sql`'{}'::integer[]`),
    /** Con dos activas a la vez, se muestra la de mayor prioridad. */
    priority: integer("priority").notNull().default(0),
    /** Quién la acompaña («Con Coca-Cola»); se muestra en la app. */
    sponsorName: text("sponsor_name"),
    productIds: uuid("product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    merchantIds: uuid("merchant_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** Tipos de comida (categorías PRODUCT): suman los productos con foto de esos tipos. */
    foodTypeIds: uuid("food_type_ids").array().notNull().default(sql`'{}'::uuid[]`),
    paused: boolean("paused").notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index("campaigns_city_idx").on(t.cityId, t.endsAt),
    check("campaigns_dates_check", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "campaigns_daily_check",
      sql`(${t.dailyFromMinute} IS NULL AND ${t.dailyToMinute} IS NULL) OR (${t.dailyFromMinute} BETWEEN 0 AND 1439 AND ${t.dailyToMinute} BETWEEN 0 AND 1440)`,
    ),
  ],
);
export type CampaignRow = typeof campaigns.$inferSelect;

/** Vistas, toques y productos agregados por día (un registro por campaña y día). */
export const campaignStats = pgTable(
  "campaign_stats",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    adds: integer("adds").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.day] })],
);

/**
 * Tipos de comida de cada momento del día (ADR 0104), elegidos en el admin. Sin fila, se usan los
 * de `DAYPARTS`: así no aparece una hamburguesa a las 8 de la mañana.
 */
export const homeDayparts = pgTable("home_dayparts", {
  key: text("key").$type<DaypartKey>().primaryKey(),
  foodTypeIds: uuid("food_type_ids").array().notNull().default(sql`'{}'::uuid[]`),
  ...timestamps,
});
