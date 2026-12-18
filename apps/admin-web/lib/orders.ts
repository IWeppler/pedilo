import { type OrderStatus, isOrderFinal } from "@pedilo/domain";

/** Textos de pedidos para soporte (ADR 0102). */
export const PAYMENT_METHOD_LABELS: Record<string, string> = { MERCADO_PAGO: "Mercado Pago", CASH: "Efectivo", TRANSFER: "Transferencia" };
export const FULFILLMENT_LABELS: Record<string, string> = { DELIVERY: "Envío", PICKUP: "Retira" };
export const ACTOR_LABELS: Record<string, string> = { CUSTOMER: "Cliente", MERCHANT: "Comercio", SYSTEM: "Sistema" };

const BAD: OrderStatus[] = ["CANCELLED", "REJECTED", "EXPIRED", "DELIVERY_FAILED"];

/** Cómo se pinta el estado: en curso resalta, terminado bien es neutro, terminado mal es rojo. */
export function statusTone(status: OrderStatus): "live" | "done" | "bad" {
  if (BAD.includes(status)) return "bad";
  return isOrderFinal(status) ? "done" : "live";
}

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  APPROVED: "Cobrado",
  REJECTED: "Rechazado",
  CANCELLED: "Cancelado",
  REFUND_PENDING: "Devolución en curso",
  PARTIALLY_REFUNDED: "Devuelto en parte",
  REFUNDED: "Devuelto",
  REFUND_BLOCKED: "No se pudo devolver",
  MANUAL_REVIEW: "Para revisar",
};

/** WhatsApp con el número argentino completo: 54 9 + los últimos 10 dígitos. */
export function whatsappHref(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return `https://wa.me/${digits.startsWith("549") ? digits : `549${digits.slice(-10)}`}`;
}

/** «hace 12 min», «hace 3 h»; para pedidos en curso, donde importa cuánto pasó. */
export function ago(iso: string, now = Date.now()) {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
}
