/**
 * Mora escalonada del comercio (ADR 0068, MODELO-DE-NEGOCIO «Pago mensual y mora»).
 *
 * Cada deuda empieza a contar el día 1 del mes para la cuota, y el día que vence para una
 * liquidación. La mora solo corre con $10.000 o más pendientes, desde el día en que se llegó a ese
 * monto (ADR 0100):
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

/** Debajo de esto no hay aviso ni pausa (ADR 0100): $10.000, en centavos. */
export const BILLING_MIN_DEBT_MINOR = 1_000_000;

/**
 * Desde cuándo cuenta la mora: el día en que lo pendiente, sumado de lo más viejo a lo más nuevo,
 * llegó al mínimo. No desde lo más viejo: si no, una deuda chica de hace semanas pausaría al
 * comercio sin aviso apenas se le sume otra. Null si no llega.
 */
export function billingDebtStart(items: ReadonlyArray<{ startsAt: Date; outstandingMinor: number }>): Date | null {
  let total = 0;
  return items.find((i) => (total += i.outstandingMinor) >= BILLING_MIN_DEBT_MINOR)?.startsAt ?? null;
}

/** `startsAt`: desde cuándo cuenta la mora (`billingDebtStart`; null = nada pendiente). */
export function billingLateness(startsAt: Date | null, now: Date): BillingLateness {
  if (!startsAt || now.getTime() < startsAt.getTime()) return { stage: BillingStage.CURRENT, day: 0, pauseAt: null };
  const day = Math.floor((now.getTime() - startsAt.getTime()) / DAY_MS) + 1;
  const pauseAt = new Date(startsAt.getTime() + (BILLING_PAUSE_DAY - 1) * DAY_MS);
  const stage = day >= BILLING_PAUSE_DAY ? BillingStage.PAUSED : day >= BILLING_WARNING_DAY ? BillingStage.WARNING : BillingStage.NOTICE;
  return { stage, day, pauseAt };
}
