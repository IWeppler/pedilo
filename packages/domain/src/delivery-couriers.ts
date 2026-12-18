/**
 * Quién reparte los pedidos con envío del comercio (ADR 0101). Al marcar listo un pedido con envío
 * se pide repartidor solo, según la elección:
 * - OWN: solo a los repartidores del comercio (si tiene alguno en la app); a nadie más.
 * - BOTH: primero a los del comercio, 90 s (ADR 0052), y después a todos los de la ciudad.
 * - VOYYA: a los de la ciudad (con la misma prioridad si el comercio tuviera equipo).
 */
export const DELIVERY_COURIERS = ["OWN", "BOTH", "VOYYA"] as const;
export type DeliveryCouriers = (typeof DELIVERY_COURIERS)[number];

export const DELIVERY_COURIERS_LABELS: Record<DeliveryCouriers, { title: string; hint: string }> = {
  OWN: {
    title: "Solo los míos",
    hint: "Al marcarlo listo, el envío les llega solo a tus repartidores. Si nadie lo toma, lo volvés a ofrecer a todos desde el pedido.",
  },
  BOTH: { title: "Los míos y los de Voyya", hint: "Al marcarlo listo, primero se lo ofrecemos a los tuyos y, si nadie lo toma, a los de Voyya." },
  VOYYA: { title: "Solo los de Voyya", hint: "Al marcarlo listo, buscamos un repartidor de la ciudad." },
};

/**
 * Qué oferta sale sola al marcar listo un envío; null = ninguna (no eligió, o eligió los propios y
 * no tiene ninguno en la app: los manda por su cuenta).
 */
export function autoCourierOffer(couriers: DeliveryCouriers | null, hasTeam: boolean): { teamOnly: boolean } | null {
  if (couriers === null) return null;
  if (couriers === "OWN") return hasTeam ? { teamOnly: true } : null;
  return { teamOnly: false };
}
