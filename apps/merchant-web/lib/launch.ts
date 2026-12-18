import "server-only";

import type { MerchantDetail } from "@pedilo/api-client";
import type { DeliveryCouriers } from "@pedilo/domain";

import { merchantCall } from "@/lib/api";
import { mainLocation } from "@/lib/location";

/**
 * «Poné tu comercio en marcha» (ADR 0101): lo que el servidor sabe de cada paso. Los avisos con
 * sonido valen por dispositivo y los resuelve el navegador; el resto sale de la API.
 */
export interface LaunchSteps {
  menu: { activeProducts: number };
  payments: { state: "connected" | "exempt" | "unavailable" | "reauth" | "pending"; required: boolean };
  delivery: { choice: DeliveryCouriers | null; acceptsDelivery: boolean; team: number };
}

/** Pasos que quedan del lado del servidor (catálogo, Mercado Pago y entregas). */
export const serverPending = (s: LaunchSteps): number =>
  [s.menu.activeProducts > 0, s.payments.state !== "pending" && s.payments.state !== "reauth", deliveryDone(s.delivery)].filter(
    (done) => !done,
  ).length;

/** Sin envío no hay a quién elegir: con retiro en el local ya está. */
export const deliveryDone = (d: LaunchSteps["delivery"]): boolean => d.choice !== null || !d.acceptsDelivery;

export async function getLaunchSteps(merchant: MerchantDetail): Promise<LaunchSteps> {
  const merchantId = merchant.id;
  const path = { params: { path: { merchantId } } };
  const [menu, mp, team, listing] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/menu", path)),
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/mercadopago", path)),
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/couriers", path)).catch(() => []),
    // Con una API anterior a la regla (ADR 0071), se toma como no exigida.
    merchantCall((api) => api.GET("/v1/merchant-listing-settings")).catch(() => ({ requireCardPayment: false })),
  ]);
  const payments: LaunchSteps["payments"]["state"] = mp.connected
    ? "connected"
    : mp.status === "NEEDS_REAUTH"
      ? "reauth"
      : merchant.payment.cardExempt
        ? "exempt"
        : !mp.available
          ? "unavailable"
          : "pending";
  return {
    menu: { activeProducts: menu.products.filter((p) => p.active).length },
    payments: { state: payments, required: listing.requireCardPayment && !merchant.payment.cardExempt },
    delivery: {
      choice: merchant.deliveryCouriers,
      acceptsDelivery: mainLocation(merchant)?.acceptsDelivery ?? false,
      team: team.length,
    },
  };
}
