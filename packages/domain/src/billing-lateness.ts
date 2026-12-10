/**
 * Mora escalonada del comercio (ADR 0068, MODELO-DE-NEGOCIO «Pago mensual y mora»).
 *
 * La cuenta empieza el día 1 del mes para la cuota, y el día que vence para una liquidación. Manda
 * lo más viejo que sigue sin pagar:
 * - día 1: aviso en el panel («Tenés un pago pendiente»);
 * - día 5: advertencia («si no lo pagás, en 5 días tu comercio deja de aparecer en la app»);
 * - día 10: el comercio se pausa y no aparece en la app. Al pagar se reactiva solo.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const BILLING_WARNING_DAY = 5;
export const BILLING_PAUSE_DAY = 10;

export const BillingStage = {
  /** Sin nada pendiente que ya haya empezado a contar. */
  CURRENT: "CURRENT",
  NOTICE: "NOTICE",
  WARNING: "WARNING",
  PAUSED: "PAUSED",
} as const;
export type BillingStage = (typeof BillingStage)[keyof typeof BillingStage];

export interface BillingLateness {
  stage: BillingStage;
  /** Día de mora: 1 el primer día; 0 si no hay mora. */
  day: number;
  /** Cuándo se pausa (o se pausó) el comercio; null sin mora. */
  pauseAt: Date | null;
}

/** `startsAt`: desde cuándo cuenta lo más viejo que sigue sin pagar (null = nada pendiente). */
export function billingLateness(startsAt: Date | null, now: Date): BillingLateness {
  if (!startsAt || now.getTime() < startsAt.getTime()) return { stage: BillingStage.CURRENT, day: 0, pauseAt: null };
  const day = Math.floor((now.getTime() - startsAt.getTime()) / DAY_MS) + 1;
  const pauseAt = new Date(startsAt.getTime() + (BILLING_PAUSE_DAY - 1) * DAY_MS);
  const stage = day >= BILLING_PAUSE_DAY ? BillingStage.PAUSED : day >= BILLING_WARNING_DAY ? BillingStage.WARNING : BillingStage.NOTICE;
  return { stage, day, pauseAt };
}
