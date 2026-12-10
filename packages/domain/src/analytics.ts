import type { FulfillmentType, OrderStatus } from "./orders";
import type { DeliveryStatus } from "./deliveries";
import type { PaymentMethod } from "./payments";

/**
 * Plan de eventos de la analítica de producto (backlog 19.1, ADR 0062). Lista cerrada: las apps y la
 * API mandan eventos solo a través de un `track` tipado con este mapa, así que un evento o una
 * propiedad fuera de la lista no compila.
 *
 * Reglas:
 * - Nombres en snake_case, verbo en pasado (`merchant_viewed`).
 * - Nunca datos personales: ni nombre, ni teléfono, ni email, ni dirección, ni texto libre. Solo
 *   ids, montos en centavos, enums y contadores.
 * - Las personas se identifican por el id de usuario (uuid de Supabase), nada más.
 * - Comercio y ciudad por slug (`merchant_slug`, `city_slug`), que tienen la app y la API: así el
 *   embudo se corta igual de los dos lados. La API suma `merchant_id`.
 *
 * Embudo del cliente (19.3): `application_opened` (con preferencia verificada) → `merchant_viewed` →
 * `product_added` → `checkout_submitted` → `order_placed` (llegó al comercio: pagado o al recibir)
 * → `order_delivered`.
 */
export interface AnalyticsEvents {
  analytics_integration_checked: { environment: "development"; integration: "api"; validation_id: string };
  application_opened: { platform: string };
  screen_viewed: { screen: string };
  courier_availability_changed: { available: boolean };
  courier_offer_accepted: { delivery_id: string };
  courier_offer_declined: { delivery_id: string };
  courier_delivery_status_changed: { delivery_id: string; status: DeliveryStatus; seconds_queued: number; event_id: string };
  merchant_order_transitioned: { merchant_id: string; order_id: string; from_status: OrderStatus; status: OrderStatus };
  order_progressed: {
    order_id: string; merchant_id: string; merchant_slug: string; city_slug: string | null;
    status: OrderStatus; from_status: OrderStatus | null; fulfillment: FulfillmentType;
    scheduled: boolean; minutes_in_previous_status: number; minutes_since_placed: number | null;
    minutes_acceptance: number | null; minutes_preparation: number | null; minutes_delivery: number | null;
  };
  api_health: { route: string; method: string; requests: number; errors_5xx: number; errors_4xx: number; duration_ms_sum: number; duration_ms_max: number };
  worker_run: { worker: string; success: boolean; duration_ms: number; processed: number };
  // ── App del cliente ──────────────────────────────────────────────────────────────────────────
  /** Eligió o cambió la ciudad. */
  city_selected: { city_slug: string };
  /** Abrió la carta de un comercio. */
  merchant_viewed: { merchant_slug: string; is_open: boolean };
  /** Sumó un producto al carrito, desde la ficha o con el botón rápido de la carta. */
  product_added: { merchant_slug: string; product_id: string; quantity: number; unit_price_minor: number; source: "detail" | "quick_add" | "reorder" };
  /** Abrió el carrito con algo adentro. */
  cart_viewed: { merchant_slug: string; items: number; subtotal_minor: number };
  /** Tocó «Pedir» con el carrito completo (antes de que responda la API). */
  checkout_submitted: {
    merchant_slug: string;
    payment_method: PaymentMethod;
    fulfillment: FulfillmentType;
    total_minor: number;
    scheduled: boolean;
    has_coupon: boolean;
  };
  /** La API rechazó el pedido: el código de error dice por qué (cerrado, fuera de zona, etc.). */
  checkout_failed: { merchant_slug: string; error_code: string };

  // ── API (eventos del servidor, ligados al cliente del pedido) ──────────────────────────────────
  /** El pedido llegó al comercio: al crearlo si paga al recibir, al aprobarse el pago si es con tarjeta. */
  order_placed: {
    order_id: string;
    merchant_id: string;
    merchant_slug: string;
    city_slug: string | null;
    payment_method: PaymentMethod;
    fulfillment: FulfillmentType;
    total_minor: number;
    scheduled: boolean;
    /** Desde que se creó hasta que llegó al comercio (con tarjeta, lo que tardó en pagar). */
    seconds_to_place: number;
  };
  order_delivered: {
    order_id: string;
    merchant_id: string;
    merchant_slug: string;
    city_slug: string | null;
    fulfillment: FulfillmentType;
    total_minor: number;
    /** Desde que se creó hasta que se entregó o se retiró. */
    minutes_total: number;
  };
  /** Terminó sin entregarse: cancelado, rechazado o vencido. */
  order_cancelled: {
    order_id: string;
    merchant_id: string;
    merchant_slug: string;
    city_slug: string | null;
    status: string;
    actor: string;
    /** En qué estado estaba cuando se cayó (PLACED, ACCEPTED…). */
    from_status: string;
  };
}

export type AnalyticsEventName = keyof AnalyticsEvents;

/** Propiedades que van en todos los eventos de una app (super properties). */
export interface AnalyticsContext {
  app: "customer" | "courier" | "merchant" | "api";
  city_slug?: string | null;
  merchant_id?: string | null;
}
