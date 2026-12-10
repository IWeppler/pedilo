import type { CommissionBracket, MerchantCategory, MinorUnits, PlanCode, PlanTerms } from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { merchants } from "../merchants/schema";
import { orders } from "../orders/schema";

/**
 * Versiones de pricing (SPEC §6.1–6.2, ADR 0012): tramos, topes por rubro y términos de cada plan.
 * Inmutables: un cambio de precios es una versión nueva con `effective_from` futura. Los pedidos
 * guardan la versión con la que se calcularon, así nunca hay cambios retroactivos.
 */
export const pricingVersions = pgTable("pricing_versions", {
  id: text("id").primaryKey(),
  brackets: jsonb("brackets").$type<CommissionBracket[]>().notNull(),
  /** `null` en un rubro = sin tope. */
  capsByCategory: jsonb("caps_by_category").$type<Record<MerchantCategory, MinorUnits | null>>().notNull(),
  plans: jsonb("plans").$type<Record<PlanCode, PlanTerms>>().notNull(),
  /** Desde cuándo rige. La vigente es la de mayor `effective_from` que ya empezó. */
  effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Plan de cada comercio con historial. El vigente es el que tiene `ends_at` null.
 * Sin fila = plan Emprendedor ($0 de mensualidad).
 */
export const merchantPlans = pgTable(
  "merchant_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    planCode: text("plan_code").$type<PlanCode>().notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    reason: text("reason"),
    assignedBy: uuid("assigned_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("merchant_plans_current_unique").on(t.merchantId).where(sql`${t.endsAt} IS NULL`),
    index("merchant_plans_merchant_idx").on(t.merchantId, t.startsAt),
    check("merchant_plans_code_check", sql`${t.planCode} IN ('EMPRENDEDOR', 'NEGOCIO', 'PRO')`),
  ],
);

export const CommissionEntryKind = {
  /** Comisión devengada al completar un pedido (SPEC §6.3). */
  ACCRUED: "ACCRUED",
  /** Corrección manual de un admin (positiva o negativa), con motivo. Nunca se borran asientos. */
  ADJUSTMENT: "ADJUSTMENT",
  /** Crédito por una promo de Pedilo (ADR 0047): negativo, uno por pedido. */
  PROMO_CREDIT: "PROMO_CREDIT",
  /** Cargo por publicidad (banner aprobado, ADR 0048): positivo, sin pedido. */
  AD_FEE: "AD_FEE",
  /**
   * Tarifa de servicio que el cliente pagó en efectivo o por transferencia (ADR 0049): la cobró el
   * comercio y se la debe a Pedilo. Positivo, uno por pedido. Con tarjeta la retiene el split.
   */
  SERVICE_FEE: "SERVICE_FEE",
} as const;
export type CommissionEntryKind = (typeof CommissionEntryKind)[keyof typeof CommissionEntryKind];

/**
 * Cuenta de comisiones por cobrar de cada comercio (no es una billetera). Append-only: el saldo
 * es la suma de los asientos; las correcciones son asientos compensatorios.
 */
export const commissionEntries = pgTable(
  "commission_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "restrict" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
    kind: text("kind").$type<CommissionEntryKind>().notNull(),
    /** Positivo = el comercio le debe a Pedilo; negativo = crédito a favor del comercio. */
    amountMinor: integer("amount_minor").notNull(),
    description: text("description").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Un pedido devenga una sola vez, aunque la transición se reintente.
    uniqueIndex("commission_entries_accrued_unique").on(t.orderId).where(sql`${t.kind} = 'ACCRUED'`),
    // Crédito por la promo de Pedilo del pedido (ADR 0047): uno por pedido.
    uniqueIndex("commission_entries_promo_credit_unique").on(t.orderId).where(sql`${t.kind} = 'PROMO_CREDIT'`),
    // Tarifa de servicio cobrada por el comercio (ADR 0049): una por pedido.
    uniqueIndex("commission_entries_service_fee_unique").on(t.orderId).where(sql`${t.kind} = 'SERVICE_FEE'`),
    index("commission_entries_merchant_idx").on(t.merchantId, t.createdAt),
    check("commission_entries_kind_check", sql`${t.kind} IN ('ACCRUED', 'ADJUSTMENT', 'PROMO_CREDIT', 'AD_FEE', 'SERVICE_FEE')`),
    check("commission_entries_order_check", sql`${t.kind} NOT IN ('ACCRUED', 'PROMO_CREDIT', 'SERVICE_FEE') OR ${t.orderId} IS NOT NULL`),
    check("commission_entries_amount_check", sql`${t.amountMinor} <> 0`),
  ],
);

/**
 * Liquidación semanal (SPEC §8.4, ADR 0013): agrupa los asientos de un comercio hasta un corte.
 * Inmutable: el estado (pendiente, parcial, pagada, vencida) sale de los pagos y el vencimiento.
 */
export const settlements = pgTable(
  "settlements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "restrict" }),
    /** Corte anterior (informativo: puede incluir asientos más viejos que no se habían liquidado). */
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    /** Corte de la semana: entran los asientos creados antes de este instante. */
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    totalMinor: integer("total_minor").notNull(),
    entryCount: integer("entry_count").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("settlements_merchant_period_unique").on(t.merchantId, t.periodEnd),
    index("settlements_due_idx").on(t.dueAt),
    check("settlements_total_check", sql`${t.totalMinor} > 0 AND ${t.entryCount} > 0`),
    check("settlements_period_check", sql`${t.periodStart} < ${t.periodEnd} AND ${t.dueAt} > ${t.periodEnd}`),
  ],
);

/** Qué asientos entraron en cada liquidación. Un asiento entra en una sola. */
export const settlementAllocations = pgTable(
  "settlement_allocations",
  {
    settlementId: uuid("settlement_id")
      .notNull()
      .references(() => settlements.id, { onDelete: "restrict" }),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => commissionEntries.id, { onDelete: "restrict" }),
  },
  (t) => [uniqueIndex("settlement_allocations_entry_unique").on(t.entryId), index("settlement_allocations_settlement_idx").on(t.settlementId)],
);

/** MERCADO_PAGO: lo pagó el comercio desde su panel (ADR 0068); el admin registra los otros. */
export const SettlementPaymentMethod = { TRANSFER: "TRANSFER", CASH: "CASH", OTHER: "OTHER", MERCADO_PAGO: "MERCADO_PAGO" } as const;
export type SettlementPaymentMethod = (typeof SettlementPaymentMethod)[keyof typeof SettlementPaymentMethod];

/** Pagos del comercio a Pedilo contra una liquidación. Parciales permitidos; nunca más que lo adeudado. */
export const settlementPayments = pgTable(
  "settlement_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    settlementId: uuid("settlement_id")
      .notNull()
      .references(() => settlements.id, { onDelete: "restrict" }),
    amountMinor: integer("amount_minor").notNull(),
    method: text("method").$type<SettlementPaymentMethod>().notNull(),
    /** Número de operación, comprobante, etc. */
    reference: text("reference"),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("settlement_payments_settlement_idx").on(t.settlementId),
    check("settlement_payments_amount_check", sql`${t.amountMinor} > 0`),
    check("settlement_payments_method_check", sql`${t.method} IN ('TRANSFER', 'CASH', 'OTHER', 'MERCADO_PAGO')`),
  ],
);

export type SettlementRow = typeof settlements.$inferSelect;
export type SettlementPaymentRow = typeof settlementPayments.$inferSelect;
export type PricingVersionRow = typeof pricingVersions.$inferSelect;
export type MerchantPlanRow = typeof merchantPlans.$inferSelect;
export type CommissionEntryRow = typeof commissionEntries.$inferSelect;

/**
 * Tarifa de servicio que paga el cliente en cada pedido (ADR 0049). Una sola fila; se edita desde
 * el admin. Sin `startsAt` (o con fecha futura) no se cobra: así arranca el piloto. Cada pedido
 * guarda la tarifa con la que se hizo.
 */
export const serviceFeeSettings = pgTable(
  "service_fee_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** Monto por pedido, en centavos. */
    amountMinor: integer("amount_minor").notNull(),
    /** Desde cuándo se cobra; null = todavía no. */
    startsAt: timestamp("starts_at", { withTimezone: true }),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("service_fee_settings_single_row_check", sql`${t.id} = 1`),
    check("service_fee_settings_amount_check", sql`${t.amountMinor} BETWEEN 0 AND 10000000`),
  ],
);

export const subscriptionTerms = pgTable("subscription_terms", {
  merchantId: uuid("merchant_id").notNull().references(() => merchants.id, { onDelete: "restrict" }),
  fromMonth: text("from_month").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  /** La mora de la cuota no cuenta antes de que el comercio se adhiera (ADR 0068). */
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("subscription_terms_month_idx").on(t.merchantId, t.fromMonth),
  check("subscription_terms_amount_check", sql`${t.amountMinor} >= 0`),
]).enableRLS();

export const subscriptionPayments = pgTable("subscription_payments", {
  id: uuid("id").primaryKey(),
  merchantId: uuid("merchant_id").notNull().references(() => merchants.id, { onDelete: "restrict" }),
  month: text("month").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  reference: text("reference"),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("subscription_payments_month_idx").on(t.merchantId, t.month),
  check("subscription_payments_amount_check", sql`${t.amountMinor} > 0`),
]).enableRLS();

/** Un pago rechazado no cierra el cobro: el comercio puede reintentar con el mismo link. */
export const BillingCheckoutStatus = { PENDING: "PENDING", APPROVED: "APPROVED" } as const;
export type BillingCheckoutStatus = (typeof BillingCheckoutStatus)[keyof typeof BillingCheckoutStatus];

/**
 * Pago del comercio a Pedilo con link de Mercado Pago (ADR 0068): cubre todo lo pendiente. Al
 * aprobarse se reparte de lo más viejo a lo más nuevo entre cuotas y liquidaciones. Lo que sobra
 * (si el admin registró otro pago mientras tanto) queda en `unallocated_minor` para devolverlo.
 */
export const merchantBillingCheckouts = pgTable("merchant_billing_checkouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  merchantId: uuid("merchant_id").notNull().references(() => merchants.id, { onDelete: "restrict" }),
  amountMinor: integer("amount_minor").notNull(),
  status: text("status").$type<BillingCheckoutStatus>().notNull().default("PENDING"),
  providerPreferenceId: text("provider_preference_id"),
  checkoutUrl: text("checkout_url"),
  providerPaymentId: text("provider_payment_id"),
  unallocatedMinor: integer("unallocated_minor").notNull().default(0),
  createdBy: uuid("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (t) => [
  index("merchant_billing_checkouts_merchant_idx").on(t.merchantId, t.createdAt),
  uniqueIndex("merchant_billing_checkouts_payment_unique").on(t.providerPaymentId),
  check("merchant_billing_checkouts_amount_check", sql`${t.amountMinor} > 0 AND ${t.unallocatedMinor} >= 0`),
  check("merchant_billing_checkouts_status_check", sql`${t.status} IN ('PENDING', 'APPROVED')`),
]).enableRLS();
