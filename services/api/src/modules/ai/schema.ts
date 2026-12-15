import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { merchants } from "../merchants/schema";

/** Funciones que usan IA. Cada una suma su consumo en `ai_usage`. */
export type AiFeature = "menu.photo_import";
export type AiUsageStatus = "PENDING" | "OK" | "FAILED";

/**
 * Cada llamada a un modelo de IA (ADR 0075): quién la pidió, qué consumió y cuánto costó. También
 * es el cupo: `units` son las lecturas que gasta ese día (0 si falló sin consumir).
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    feature: text("feature").$type<AiFeature>().notNull(),
    status: text("status").$type<AiUsageStatus>().notNull().default("PENDING"),
    units: integer("units").notNull(),
    model: text("model"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** Micro-dólares (US$ 1 = 1.000.000). */
    costMicros: integer("cost_micros").notNull().default(0),
    actorUserId: uuid("actor_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_usage_merchant_idx").on(t.merchantId, t.feature, t.createdAt),
    index("ai_usage_created_idx").on(t.createdAt),
    check("ai_usage_status_check", sql`${t.status} IN ('PENDING', 'OK', 'FAILED')`),
    check("ai_usage_amounts_check", sql`${t.units} >= 0 AND ${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0 AND ${t.costMicros} >= 0`),
  ],
);

/** Configuración de la IA, editable desde el admin: una sola fila (id = 1). */
export const aiSettings = pgTable(
  "ai_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** Lecturas de carta por comercio y por día. 0 = apagada. */
    menuReadsPerDay: integer("menu_reads_per_day").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("ai_settings_single_row", sql`${t.id} = 1`), check("ai_settings_reads_check", sql`${t.menuReadsPerDay} >= 0`)],
);
