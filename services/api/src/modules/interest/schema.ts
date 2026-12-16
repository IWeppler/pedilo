import type {
  CourierAvailability,
  InterestAudience,
  InterestCategory,
  MerchantDelivery,
  OrderFrequency,
  Vehicle,
  WeeklyOrders,
  WouldUse,
} from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { timestamps } from "../../lib/timestamps";

export interface CustomerAnswers {
  wouldUse: WouldUse;
  orderFrequency: OrderFrequency;
  categories: InterestCategory[];
}
export interface MerchantAnswers {
  businessName: string;
  category: InterestCategory;
  delivery: MerchantDelivery;
  weeklyOrders: WeeklyOrders;
}
export interface CourierAnswers {
  vehicle: Vehicle;
  availability: CourierAvailability[];
}

/**
 * Personas que dejaron sus datos en la web antes de la apertura (ADR 0085). Una fila por contacto y
 * tipo de formulario. La localidad es texto libre: sirve para saber dónde piden que lleguemos.
 */
export const interestSignups = pgTable(
  "interest_signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    audience: text("audience").$type<InterestAudience>().notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    email: text("email"),
    /** El celular o el email: la misma persona cuenta una sola vez. */
    contactKey: text("contact_key").notNull(),
    city: text("city").notNull(),
    cityKey: text("city_key").notNull(),
    answers: jsonb("answers").$type<CustomerAnswers | MerchantAnswers | CourierAnswers>().notNull(),
    /** De qué link o QR vino la primera vez. */
    source: text("source"),
    /** Cuándo aceptó recibir novedades y promociones; null = solo se la contacta por lo que pidió. */
    promoOptInAt: timestamp("promo_opt_in_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("interest_signups_contact_unique").on(t.audience, t.contactKey),
    index("interest_signups_created_idx").on(t.createdAt),
    check("interest_signups_audience_check", sql`${t.audience} IN ('CUSTOMER', 'MERCHANT', 'COURIER')`),
    check("interest_signups_contact_check", sql`${t.phone} IS NOT NULL OR ${t.email} IS NOT NULL`),
  ],
);

export type InterestSignupRow = typeof interestSignups.$inferSelect;
