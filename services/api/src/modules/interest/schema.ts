import type {
  CourierAvailability,
  ExpenseCategory,
  InterestAudience,
  InterestCategory,
  LaunchPlan,
  MerchantDelivery,
  OrderFrequency,
  PaidBy,
  SurveyAudience,
  SurveyRecord,
  Vehicle,
  WeeklyOrders,
  WouldUse,
} from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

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
    /** Sin nombre ni localidad si vino de un cuestionario, que no los pide (ADR 0089). */
    name: text("name"),
    phone: text("phone"),
    email: text("email"),
    /** El celular o el email: la misma persona cuenta una sola vez. */
    contactKey: text("contact_key").notNull(),
    city: text("city"),
    cityKey: text("city_key"),
    answers: jsonb("answers").$type<CustomerAnswers | MerchantAnswers | CourierAnswers>().notNull(),
    /** De qué link o QR vino la primera vez. */
    source: text("source"),
    /** Cuándo aceptó recibir novedades y promociones; null = solo se la contacta por lo que pidió. */
    promoOptInAt: timestamp("promo_opt_in_at", { withTimezone: true }),
    /** Ya no se usa (ADR 0090). Se borra en otra migración, con la API nueva publicada. */
    stage: text("stage").notNull().default("NEW"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("interest_signups_contact_unique").on(t.audience, t.contactKey),
    index("interest_signups_created_idx").on(t.createdAt),
    check("interest_signups_audience_check", sql`${t.audience} IN ('CUSTOMER', 'MERCHANT', 'COURIER')`),
    check("interest_signups_stage_check", sql`${t.stage} IN ('NEW', 'CONTACTED', 'MEETING', 'JOINED', 'DISCARDED')`),
    check("interest_signups_contact_check", sql`${t.phone} IS NOT NULL OR ${t.email} IS NOT NULL`),
  ],
);

export type InterestSignupRow = typeof interestSignups.$inferSelect;

/**
 * Cuestionarios contestados (ADR 0089). Sin contacto son anónimos; con contacto van unidos a la
 * persona, cuentan una sola vez y se borran con ella.
 */
export const surveyResponses = pgTable(
  "survey_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    audience: text("audience").$type<SurveyAudience>().notNull(),
    signupId: uuid("signup_id").references(() => interestSignups.id, { onDelete: "cascade" }),
    answers: jsonb("answers").$type<SurveyRecord>().notNull(),
    source: text("source"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("survey_responses_signup_unique").on(t.signupId),
    index("survey_responses_audience_idx").on(t.audience, t.createdAt),
    check("survey_responses_audience_check", sql`${t.audience} IN ('CUSTOMER', 'MERCHANT')`),
  ],
).enableRLS();

/**
 * Links privados al informe para patrocinadores (ADR 0087). Se guarda solo el hash del token: el
 * link se muestra una vez, al crearlo.
 */
export const sponsorLinks = pgTable(
  "sponsor_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Para quién es: aparece en el informe. */
    label: text("label").notNull(),
    tokenHash: text("token_hash").notNull(),
    /** Desde qué día se cuentan los pedidos reales. Null = el informe no los muestra. */
    ordersSince: date("orders_since"),
    /** Muestra el plan de inversión (ADR 0088): solo para quien pone la plata. */
    includesPlan: boolean("includes_plan").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
    createdBy: uuid("created_by").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("sponsor_links_token_unique").on(t.tokenHash)],
);

/** Plan de inversión (ADR 0088): una sola fila. Los montos viven acá y no en el código, que es público. */
export const launchPlan = pgTable(
  "launch_plan",
  { id: integer("id").primaryKey(), content: jsonb("content").$type<LaunchPlan>().notNull(), ...timestamps },
  (t) => [check("launch_plan_single_check", sql`${t.id} = 1`)],
).enableRLS();

/** Lo que se gastó de verdad. Las promociones no van acá: salen de los pedidos. */
export const launchExpenses = pgTable(
  "launch_expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    spentOn: date("spent_on").notNull(),
    category: text("category").$type<ExpenseCategory>().notNull(),
    amountMinor: integer("amount_minor").notNull(),
    note: text("note").notNull(),
    paidBy: text("paid_by").$type<PaidBy>().notNull(),
    createdBy: uuid("created_by").notNull(),
    ...timestamps,
  },
  (t) => [
    check("launch_expenses_category_check", sql`${t.category} IN ('CONTENT', 'ADS', 'PRINT', 'INFRA', 'TAX', 'OTHER')`),
    check("launch_expenses_paid_by_check", sql`${t.paidBy} IN ('INVESTOR', 'OWN')`),
    check("launch_expenses_amount_check", sql`${t.amountMinor} > 0`),
  ],
).enableRLS();
