/**
 * Temas de los avisos al comercio (ADR 0070). Cada dispositivo del comercio elige cuáles recibe;
 * los avisos de prueba llegan siempre. El orden es el de la lista del panel.
 */
export const MerchantAlertTopic = {
  ORDERS: "ORDERS",
  CHAT: "CHAT",
  DELIVERY: "DELIVERY",
  CLAIMS: "CLAIMS",
  ACCOUNT: "ACCOUNT",
} as const;
export type MerchantAlertTopic = (typeof MerchantAlertTopic)[keyof typeof MerchantAlertTopic];

export const MERCHANT_ALERT_TOPICS: ReadonlyArray<{ topic: MerchantAlertTopic; label: string; hint: string }> = [
  { topic: "ORDERS", label: "Pedidos nuevos", hint: "Cuando entra un pedido y una hora antes de uno programado." },
  { topic: "CHAT", label: "Mensajes", hint: "Cuando te escribe un cliente o un repartidor." },
  { topic: "DELIVERY", label: "Problemas con el reparto", hint: "Si un repartidor deja un envío o no pudo entregarlo." },
  { topic: "CLAIMS", label: "Reclamos", hint: "Reclamos nuevos y sus novedades." },
  { topic: "ACCOUNT", label: "Tu cuenta", hint: "Si el comercio se pausa por un pago pendiente." },
];

const TOPIC_OF_KIND: Record<string, MerchantAlertTopic> = {
  ORDER_PLACED: "ORDERS",
  SCHEDULED_REMINDER: "ORDERS",
  CHAT_MESSAGE: "CHAT",
  DELIVERY_INCIDENT: "DELIVERY",
  CLAIM_OPENED: "CLAIMS",
  CLAIM_UPDATE: "CLAIMS",
  BILLING_PAUSED: "ACCOUNT",
};

/** Tema de un aviso al comercio; null = no se puede apagar (p. ej. la prueba). */
export function merchantAlertTopic(kind: string): MerchantAlertTopic | null {
  return TOPIC_OF_KIND[kind] ?? null;
}
