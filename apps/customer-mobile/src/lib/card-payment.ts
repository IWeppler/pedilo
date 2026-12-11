import type { useRouter } from "expo-router";

import { API_URL } from "./config";

/**
 * Página de pago con tarjeta (Card Payment Brick, servida por la API, ADR 0021). El token de
 * seguimiento va en el fragmento de la URL: no llega a logs. Al terminar, la página navega a
 * `pedilo://order/{id}`, que la pantalla de pago intercepta para cerrarse.
 */
export function cardPaymentUrl(orderId: string, trackingToken: string): string {
  return `${API_URL}/pay/${encodeURIComponent(orderId)}#t=${encodeURIComponent(trackingToken)}`;
}

/** Abre el pago dentro de la app, en una hoja que sube desde abajo (ADR 0071). */
export function openCardPayment(router: ReturnType<typeof useRouter>, orderId: string, trackingToken: string): void {
  router.push({ pathname: "/pay/[orderId]", params: { orderId, t: trackingToken } });
}
