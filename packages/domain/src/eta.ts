/**
 * Hora estimada de llegada (o de retiro) de un pedido (ADR 0057).
 *
 * Primera versión: el tiempo de preparación que carga el comercio (con la demora de la pausa,
 * ADR 0056) más un viaje fijo para un pueblo chico. Se recalcula en cada etapa. Más adelante se va
 * a ponderar con el historial por rubro o local y por día y hora.
 */

/** Si el comercio no cargó su tiempo de preparación. */
export const DEFAULT_PREP_MINUTES = 25;
/** Viaje del local a la casa, con el repartidor esperando la comida o yendo a buscarla. */
export const TRAVEL_MINUTES = { min: 10, max: 20 } as const;
/** Ya retirado: solo falta el viaje. */
export const ON_THE_WAY_MINUTES = { min: 5, max: 15 } as const;
/** Lista para salir: lo que tarda en llegar el repartidor al local. */
export const COURIER_PICKUP_MINUTES = 5;
/** Ancho de la franja para retirar en el local. */
export const PICKUP_WINDOW_MINUTES = 10;
/** Pedido programado: la franja es de 30 minutos (ADR 0011). */
export const SCHEDULED_WINDOW_MINUTES = 30;
/** Cuánto puede correrse la franja sin que cuente como demora. */
export const LATE_TOLERANCE_MINUTES = 5;

/** Etapa del pedido para estimar: recibido o en cocina, listo, o ya en camino. */
export type EtaStage = "KITCHEN" | "READY" | "ON_THE_WAY";

export interface EtaInput {
  now: Date;
  stage: EtaStage;
  fulfillment: "PICKUP" | "DELIVERY";
  /** Minutos de preparación del comercio, con la demora sumada; null = sin cargar. */
  prepMinutes: number | null;
  /** Inicio de la franja de un programado; null = lo antes posible. */
  scheduledFor: Date | null;
}

export interface EtaWindow {
  from: Date;
  to: Date;
}

const MINUTE = 60_000;
const at = (base: Date, minutes: number) => new Date(Math.ceil((base.getTime() + minutes * MINUTE) / MINUTE) * MINUTE);

export function estimateArrival({ now, stage, fulfillment, prepMinutes, scheduledFor }: EtaInput): EtaWindow {
  // Un programado que todavía no salió se promete en su franja.
  if (scheduledFor && stage !== "ON_THE_WAY" && scheduledFor.getTime() > now.getTime()) {
    return { from: at(scheduledFor, 0), to: at(scheduledFor, SCHEDULED_WINDOW_MINUTES) };
  }
  const delivery = fulfillment === "DELIVERY";
  switch (stage) {
    case "KITCHEN": {
      const prep = prepMinutes ?? DEFAULT_PREP_MINUTES;
      return delivery
        ? { from: at(now, prep + TRAVEL_MINUTES.min), to: at(now, prep + TRAVEL_MINUTES.max) }
        : { from: at(now, prep), to: at(now, prep + PICKUP_WINDOW_MINUTES) };
    }
    case "READY":
      return delivery
        ? { from: at(now, COURIER_PICKUP_MINUTES + ON_THE_WAY_MINUTES.min), to: at(now, COURIER_PICKUP_MINUTES + ON_THE_WAY_MINUTES.max) }
        : { from: at(now, 0), to: at(now, 0) };
    case "ON_THE_WAY":
      return { from: at(now, ON_THE_WAY_MINUTES.min), to: at(now, ON_THE_WAY_MINUTES.max) };
  }
}

/**
 * Viene con demora: la franja de ahora se corrió más allá de lo que se prometió al principio, o
 * ya pasó el final de la franja y todavía no llegó.
 */
export function isEtaLate(window: EtaWindow, promisedTo: Date, now: Date): boolean {
  return (
    window.to.getTime() > promisedTo.getTime() + LATE_TOLERANCE_MINUTES * MINUTE ||
    now.getTime() > window.to.getTime() + LATE_TOLERANCE_MINUTES * MINUTE
  );
}
