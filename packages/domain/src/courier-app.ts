import { DeliveryStatus, Vehicle } from "./deliveries";
import type { LatLng } from "./geo";
import { formatARS } from "./money";

/** Reglas de la app del repartidor (ADR 0082): indicaciones, mapa y cola de cambios sin señal. */

// ---------------------------------------------------------------------------
// Indicaciones del envío
// ---------------------------------------------------------------------------

const SEPARATOR = " · ";
const ASK_ID = "Tiene productos +18: pedí el DNI al entregar";
const CHANGE = /^Paga con .+: llevá .+ de vuelto$/;

/** Las indicaciones del cliente, el vuelto que hay que llevar y el aviso de +18 (ADR 0037), en un texto. */
export function buildDeliveryNotes(d: {
  address: string | null;
  /** Con cuánto paga, si es en efectivo y falta cobrar. */
  paysWithMinor: number | null;
  totalMinor: number;
  askId: boolean;
}): string | null {
  const change =
    d.paysWithMinor !== null && d.paysWithMinor > d.totalMinor
      ? `Paga con ${formatARS(d.paysWithMinor)}: llevá ${formatARS(d.paysWithMinor - d.totalMinor)} de vuelto`
      : null;
  return [d.address, change, d.askId ? ASK_ID : null].filter(Boolean).join(SEPARATOR) || null;
}

/** Al revés que `buildDeliveryNotes`: el vuelto y el DNI no se pueden perder entre «Timbre B». */
export function splitDeliveryNotes(notes: string | null): { address: string | null; change: string | null; askId: string | null } {
  const parts = notes?.split(SEPARATOR) ?? [];
  const askId = parts.at(-1) === ASK_ID ? parts.pop()! : null;
  const change = CHANGE.test(parts.at(-1) ?? "") ? parts.pop()! : null;
  return { address: parts.join(SEPARATOR) || null, change, askId };
}

// ---------------------------------------------------------------------------
// Cómo llegar
// ---------------------------------------------------------------------------

/** Link de Google Maps con la ruta: al punto exacto si se conoce; si no, a la dirección en su ciudad. */
export function directionsUrl({
  address,
  city,
  point,
  vehicle,
}: {
  address: string;
  /** «Tostado, Santa Fe». Sin ella, «San Martín 850» puede ser de cualquier lado. */
  city: string | null;
  point: LatLng | null;
  vehicle: Vehicle;
}): string {
  const destination = point ? `${point.lat},${point.lng}` : [address, city, "Argentina"].filter(Boolean).join(", ");
  // En bici no se fuerza el modo: Google no tiene rutas de bici en todos los pueblos.
  const mode = vehicle === Vehicle.BIKE ? "" : `&travelmode=${vehicle === Vehicle.WALK ? "walking" : "driving"}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}${mode}`;
}

// ---------------------------------------------------------------------------
// Cola de cambios de estado
// ---------------------------------------------------------------------------

interface QueuedChange {
  deliveryId: string;
  to: DeliveryStatus;
}

/** Estado del envío contando lo que se marcó y todavía no se mandó: permite seguir sin señal. */
export function projectedStatus(status: DeliveryStatus, queue: QueuedChange[], deliveryId: string): DeliveryStatus {
  return queue.filter((a) => a.deliveryId === deliveryId).at(-1)?.to ?? status;
}

/** El servidor rechazó el primero de la cola: los siguientes de ese envío dependían de él y se descartan. */
export function queueAfterRejection<T extends QueuedChange>(queue: T[]): T[] {
  const rejected = queue[0];
  return rejected ? queue.filter((a) => a.deliveryId !== rejected.deliveryId) : [];
}

/** Sesión por renovar, demora, límite de pedidos o error del servidor: más tarde puede andar. */
export const isRetryableStatus = (status: number): boolean => status >= 500 || [401, 408, 429].includes(status);

// ---------------------------------------------------------------------------
// Qué envío sigue
// ---------------------------------------------------------------------------

/** Qué falta: retirar en el comercio, entregar al cliente, o nada. */
export type DeliveryStage = "PICKUP" | "DROPOFF" | "DONE";

export function deliveryStage(status: DeliveryStatus): DeliveryStage {
  if (status === DeliveryStatus.ASSIGNED || status === DeliveryStatus.ARRIVING_PICKUP) return "PICKUP";
  if (status === DeliveryStatus.PICKED_UP || status === DeliveryStatus.ARRIVING_DROPOFF) return "DROPOFF";
  return "DONE";
}

interface RouteDelivery {
  id: string;
  status: DeliveryStatus;
  pickupReady: boolean;
  pickup: { name: string; address: string };
}

/**
 * Orden sugerido (ADR 0083): lo que ya empezó, lo retirado (se enfría), lo listo y lo que se prepara.
 * `justPickedUp`: recién retirado; antes de irse conviene llevar lo demás que ya está listo ahí.
 * A igualdad, el orden en que los aceptó.
 */
export function orderDeliveries<T extends RouteDelivery>(list: T[], justPickedUp?: string): T[] {
  const from = list.find((d) => d.id === justPickedUp);
  const rank = (d: T): number => {
    const stage = deliveryStage(d.status);
    if (stage === "DONE") return 6;
    if (from && stage === "PICKUP" && d.pickupReady && d.pickup.name === from.pickup.name && d.pickup.address === from.pickup.address) return 0;
    if (d.id === from?.id) return 1;
    if (d.status === DeliveryStatus.ARRIVING_PICKUP || d.status === DeliveryStatus.ARRIVING_DROPOFF) return 2;
    if (stage === "DROPOFF") return 3;
    return d.pickupReady ? 4 : 5;
  };
  return [...list].sort((a, b) => rank(a) - rank(b));
}
