import { sql } from "drizzle-orm";
import { boolean, check, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { timestamps } from "../../lib/timestamps";

export const cities = pgTable(
  "cities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    province: text("province").notNull(),
    country: text("country").notNull().default("AR"),
    /** Zona horaria IANA. Santa Fe usa America/Argentina/Cordoba. */
    timezone: text("timezone").notNull().default("America/Argentina/Cordoba"),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("cities_slug_unique").on(t.slug)],
);

export type CityRow = typeof cities.$inferSelect;

export const SurchargeReason = { RAIN: "RAIN", DEMAND: "DEMAND" } as const;
export type SurchargeReason = (typeof SurchargeReason)[keyof typeof SurchargeReason];

/**
 * Recargo del envío por lluvia o demanda (ADR 0053): mientras está vigente, el envío de los pedidos
 * de la ciudad sube este porcentaje. Lo prende y lo apaga un admin; se apaga solo en `ends_at`.
 * Una fila por ciudad.
 */
export const deliverySurcharges = pgTable(
  "delivery_surcharges",
  {
    cityId: uuid("city_id")
      .primaryKey()
      .references(() => cities.id, { onDelete: "cascade" }),
    percent: smallint("percent").notNull(),
    reason: text("reason").$type<SurchargeReason>().notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("delivery_surcharges_percent_check", sql`${t.percent} BETWEEN 1 AND 200`),
    check("delivery_surcharges_reason_check", sql`${t.reason} IN ('RAIN', 'DEMAND')`),
  ],
);
