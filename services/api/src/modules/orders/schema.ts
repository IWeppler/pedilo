import type { CommissionResult, FulfillmentType, MerchantCategory, OrderStatus, PaymentMethod, PaymentStatus, PlanCode } from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { boolean, check, doublePrecision, index, integer, jsonb, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { timestamps } from "../../lib/timestamps";
// Solo para FKs (excepción documentada en ARCHITECTURE §4).
import { branches, merchants } from "../merchants/schema";

/**
 * Pedidos (SPEC §7, ADR 0007). Todo lo que el cliente vio al pedir se copia (snapshot):
 * nombres, precios, zona y datos del comercio. Editar el menú no cambia pedidos existentes.
 */
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Código corto para hablar del pedido ("P-7K3Q"). Solo para mostrar, no es único. */
    code: text("code").notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "restrict" }),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "restrict" }),
    merchantName: text("merchant_name").notNull(),
    merchantSlug: text("merchant_slug").notNull(),
    branchName: text("branch_name").notNull(),
    branchAddress: text("branch_address").notNull(),

    status: text("status").$type<OrderStatus>().notNull(),
    /** Motivo del último rechazo/cancelación/falla (lo ve el cliente). */
    statusReason: text("status_reason"),
    fulfillmentType: text("fulfillment_type").$type<FulfillmentType>().notNull(),
    paymentMethod: text("payment_method").$type<PaymentMethod>().notNull(),
    paymentStatus: text("payment_status").$type<PaymentStatus>().notNull(),

    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    /** Otra persona que recibe el envío; null = recibe el cliente de la cuenta. */
    recipient: jsonb("recipient").$type<{ name: string; phone: string }>(),
    /** Usuario autenticado que hizo el pedido; null = invitado (ADR 0007). */
    customerUserId: uuid("customer_user_id"),

    deliveryZoneId: uuid("delivery_zone_id"),
    deliveryZoneName: text("delivery_zone_name"),
    deliveryAddressLine: text("delivery_address_line"),
    deliveryAddressNotes: text("delivery_address_notes"),
    /** Punto exacto que marcó el cliente en el mapa (opcional, ADR 0023). */
    deliveryLat: doublePrecision("delivery_lat"),
    deliveryLng: doublePrecision("delivery_lng"),
    notes: text("notes"),
    /** Efectivo: con cuánto paga el cliente, para que lleven el vuelto; null = no lo dijo (ADR 0037). */
    cashPaysWithMinor: integer("cash_pays_with_minor"),
    /** El cliente confirmó ser mayor de 18 (pedido con productos +18, ADR 0037). */
    ageConfirmed: boolean("age_confirmed").notNull().default(false),
    /**
     * Control de fugas (ADR 0038): si el comercio canceló o rechazó, el cliente contesta si se lo
     * entregaron igual. DELIVERED = posible fuga para el admin.
     */
    leakCheckAnswer: text("leak_check_answer").$type<LeakCheckAnswer>(),
    leakCheckAnsweredAt: timestamp("leak_check_answered_at", { withTimezone: true }),

    subtotalMinor: integer("subtotal_minor").notNull(),
    deliveryFeeMinor: integer("delivery_fee_minor").notNull(),
    /** Parte del envío que fue recargo por lluvia o demanda (ADR 0053); 0 sin recargo. Ya está en `delivery_fee_minor`. */
    deliverySurchargeMinor: integer("delivery_surcharge_minor").notNull().default(0),
    /** Descuento de una promo del comercio (ADR 0030); 0 sin promo. */
    discountMinor: integer("discount_minor").notNull().default(0),
    /** Promo aplicada (dato: la promo es de otro módulo) y su texto al momento de pedir. */
    promotionId: uuid("promotion_id"),
    promotionLabel: text("promotion_label"),
    promotionTitle: text("promotion_title"),
    /** Código del cupón, si se usó uno. */
    couponCode: text("coupon_code"),
    /**
     * Promo de Voyya (ADR 0047): se suma a la del comercio y la paga Voyya (crédito en la
     * liquidación). 0 sin promo. total = subtotal − descuento − descuento de Voyya + envío +
     * tarifa de servicio.
     */
    platformDiscountMinor: integer("platform_discount_minor").notNull().default(0),
    platformPromotionId: uuid("platform_promotion_id"),
    platformPromotionLabel: text("platform_promotion_label"),
    platformPromotionTitle: text("platform_promotion_title"),
    platformCouponCode: text("platform_coupon_code"),
    /**
     * Tarifa de servicio que paga el cliente (ADR 0049), congelada al crear el pedido. Es de Voyya:
     * con tarjeta la retiene el split; en efectivo o transferencia queda como deuda del comercio.
     */
    serviceFeeMinor: integer("service_fee_minor").notNull().default(0),
    totalMinor: integer("total_minor").notNull(),

    /**
     * De dónde vino el pedido (ADR 0050): el banner publicitario o la oferta de la home que el
     * cliente tocó antes de pedir en ese comercio (último toque, hasta 24 h). Null = sin origen.
     * Dato, sin FK: el banner o la promo son de otros módulos y pueden borrarse.
     */
    sourceKind: text("source_kind").$type<OrderSourceKind>(),
    sourceId: uuid("source_id"),

    idempotencyKey: text("idempotency_key").notNull(),

    /** Pedido programado: inicio de la franja de 30 min (ADR 0011). Null = lo antes posible. */
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    /** Transferencia: datos del comercio al momento de pedir (snapshot). */
    transferDetails: jsonb("transfer_details").$type<TransferDetails>(),
    /** El comercio confirmó que cobró (efectivo) o que le llegó la transferencia. Nunca automático. */
    paymentConfirmedAt: timestamp("payment_confirmed_at", { withTimezone: true }),
    paymentConfirmedBy: uuid("payment_confirmed_by"),
    /** Comprobante que subió el cliente (opcional, ADR 0043). No prueba el pago: el comercio igual confirma. */
    transferReceiptPath: text("transfer_receipt_path"),
    transferReceiptAt: timestamp("transfer_receipt_at", { withTimezone: true }),

    /**
     * Comisión Voyya calculada al crear el pedido (SPEC §6.2, ADR 0012) e inmutable: si después
     * cambia el plan o el pricing, este pedido no cambia. Se devenga en el ledger al completarse.
     */
    pricingVersionId: text("pricing_version_id"),
    commissionPlan: text("commission_plan").$type<PlanCode>(),
    commissionCategory: text("commission_category").$type<MerchantCategory>(),
    commissionBasisMinor: integer("commission_basis_minor"),
    commissionMinor: integer("commission_minor"),
    commissionDetail: jsonb("commission_detail").$type<CommissionResult>(),

    /**
     * Hasta cuándo el comercio puede aceptar (snapshot al crear). Vencido sin respuesta, el worker
     * lo pasa a EXPIRED (SPEC §7.1 paso 7). Null en pedidos anteriores a esta columna.
     */
    acceptDeadlineAt: timestamp("accept_deadline_at", { withTimezone: true }),
    /**
     * Hora estimada de llegada o de retiro (ADR 0057): la franja de ahora, que se recalcula en cada
     * etapa, y el final de la primera que se prometió (para saber si viene con demora).
     */
    etaFrom: timestamp("eta_from", { withTimezone: true }),
    etaTo: timestamp("eta_to", { withTimezone: true }),
    etaPromisedTo: timestamp("eta_promised_to", { withTimezone: true }),
    /** Primera vez que el comercio lo marcó como visto (o lo aceptó/rechazó). Apaga la alarma (SPEC §10). */
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("orders_idempotency_key_unique").on(t.idempotencyKey),
    index("orders_merchant_status_idx").on(t.merchantId, t.status, t.createdAt),
    index("orders_branch_idx").on(t.branchId, t.createdAt),
    // «Mis pedidos» del cliente con cuenta (ADR 0026).
    index("orders_customer_user_idx").on(t.customerUserId, t.createdAt).where(sql`${t.customerUserId} IS NOT NULL`),
    // Pedidos por estado y fecha: tablero en vivo, pagos que vencen, ventas del mes.
    index("orders_status_idx").on(t.status, t.createdAt),
    // Último cambio del comercio: el tablero lo consulta cada pocos segundos.
    index("orders_merchant_updated_idx").on(t.merchantId, t.updatedAt),
    // Mismo teléfono desde otra cuenta (ADR 0077) y límites por teléfono (ADR 0010), en cada pedido.
    index("orders_customer_phone_idx").on(sql`right(regexp_replace(${t.customerPhone}, '[^0-9]', '', 'g'), 10)`),
    // Barrido de vencimientos: solo pedidos esperando confirmación.
    index("orders_accept_deadline_idx").on(t.acceptDeadlineAt).where(sql`${t.status} = 'PLACED'`),
    // Cupos por franja de los pedidos programados.
    index("orders_branch_slot_idx").on(t.branchId, t.scheduledFor).where(sql`${t.scheduledFor} IS NOT NULL`),
    // Métricas: pedidos que trajo cada banner u oferta.
    index("orders_source_idx").on(t.sourceKind, t.sourceId).where(sql`${t.sourceKind} IS NOT NULL`),
    check(
      "orders_source_check",
      sql`(${t.sourceKind} IS NULL AND ${t.sourceId} IS NULL) OR (${t.sourceKind} IN ('BANNER', 'OFFER', 'CAMPAIGN') AND ${t.sourceId} IS NOT NULL)`,
    ),
    check("orders_leak_check_answer_check", sql`${t.leakCheckAnswer} IS NULL OR ${t.leakCheckAnswer} IN ('DELIVERED', 'NOT_DELIVERED')`),
    check("orders_payment_method_check", sql`${t.paymentMethod} IN ('CASH', 'TRANSFER', 'MERCADO_PAGO')`),
    check("orders_transfer_details_check", sql`${t.paymentMethod} <> 'TRANSFER' OR ${t.transferDetails} IS NOT NULL`),
    check("orders_fulfillment_check", sql`${t.fulfillmentType} IN ('PICKUP', 'DELIVERY')`),
    check(
      "orders_delivery_address_check",
      sql`${t.fulfillmentType} = 'PICKUP' OR (${t.deliveryAddressLine} IS NOT NULL AND ${t.deliveryZoneName} IS NOT NULL)`,
    ),
    check(
      "orders_delivery_location_check",
      sql`(${t.deliveryLat} IS NULL AND ${t.deliveryLng} IS NULL) OR (${t.deliveryLat} BETWEEN -90 AND 90 AND ${t.deliveryLng} BETWEEN -180 AND 180)`,
    ),
    check(
      "orders_amounts_check",
      sql`${t.subtotalMinor} >= 0 AND ${t.deliveryFeeMinor} >= 0 AND ${t.deliverySurchargeMinor} BETWEEN 0 AND ${t.deliveryFeeMinor} AND ${t.discountMinor} BETWEEN 0 AND ${t.subtotalMinor} AND ${t.platformDiscountMinor} >= 0 AND ${t.serviceFeeMinor} >= 0 AND ${t.totalMinor} >= 0 AND ${t.totalMinor} = ${t.subtotalMinor} - ${t.discountMinor} - ${t.platformDiscountMinor} + ${t.deliveryFeeMinor} + ${t.serviceFeeMinor}`,
    ),
  ],
);

export const OrderSourceKind = { BANNER: "BANNER", OFFER: "OFFER", CAMPAIGN: "CAMPAIGN" } as const;
export type OrderSourceKind = (typeof OrderSourceKind)[keyof typeof OrderSourceKind];

export const LeakCheckAnswer = { DELIVERED: "DELIVERED", NOT_DELIVERED: "NOT_DELIVERED" } as const;
export type LeakCheckAnswer = (typeof LeakCheckAnswer)[keyof typeof LeakCheckAnswer];

export interface TransferDetails {
  alias: string | null;
  cbu: string | null;
  holder: string;
}

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id"),
    productName: text("product_name").notNull(),
    variantId: uuid("variant_id"),
    variantName: text("variant_name"),
    /** Precio unitario final (variante + opciones). */
    unitPriceMinor: integer("unit_price_minor").notNull(),
    quantity: smallint("quantity").notNull(),
    totalMinor: integer("total_minor").notNull(),
    notes: text("notes"),
    /** Combo (ADR 0046): lo que traía al pedirlo, para la cocina (snapshot). null = producto común. */
    comboItems: jsonb("combo_items").$type<Array<{ name: string; quantity: number }>>(),
    sortOrder: smallint("sort_order").notNull().default(0),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId, t.sortOrder),
    check("order_items_amounts_check", sql`${t.quantity} >= 1 AND ${t.totalMinor} = ${t.unitPriceMinor} * ${t.quantity}`),
  ],
);

export const orderItemOptions = pgTable(
  "order_item_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "cascade" }),
    modifierId: uuid("modifier_id"),
    groupName: text("group_name").notNull(),
    name: text("name").notNull(),
    quantity: smallint("quantity").notNull(),
    priceDeltaMinor: integer("price_delta_minor").notNull(),
  },
  (t) => [index("order_item_options_item_idx").on(t.orderItemId)],
);

export const OrderActorType = { CUSTOMER: "CUSTOMER", MERCHANT: "MERCHANT", SYSTEM: "SYSTEM" } as const;
export type OrderActorType = (typeof OrderActorType)[keyof typeof OrderActorType];

/** Historial inmutable de cambios de estado (SPEC §15 order_events). */
export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    fromStatus: text("from_status").$type<OrderStatus>(),
    toStatus: text("to_status").$type<OrderStatus>().notNull(),
    actorType: text("actor_type").$type<OrderActorType>().notNull(),
    actorUserId: uuid("actor_user_id"),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("order_events_order_idx").on(t.orderId, t.createdAt),
    // Reportes: qué pedidos llegaron o se completaron en un período.
    index("order_events_status_idx").on(t.toStatus, t.createdAt),
  ],
);

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
export type OrderItemOptionRow = typeof orderItemOptions.$inferSelect;
export type OrderEventRow = typeof orderEvents.$inferSelect;
