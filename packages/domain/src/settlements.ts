import { localWeekdayMinute } from "./schedule";

/**
 * Liquidación semanal de comisiones (SPEC §8.4, ADR 0013).
 *
 * - Corte: lunes 08:00 en la zona horaria de liquidación. Una semana va de un corte al siguiente.
 * - El estado no se guarda: sale del total, lo pagado y el vencimiento.
 */

const MINUTE_MS = 60_000;

/** Minuto local del lunes en que cierra la semana: lunes 08:00 (ADR 0039). */
export const SETTLEMENT_CUTOFF_MINUTE = 8 * 60;

const WEEK_MINUTES = 7 * 24 * 60;

/**
 * Último corte semanal (lunes 08:00 local) que ya pasó en `now`. Si `now` es justo el corte,
 * devuelve ese mismo instante. Supone que la zona no cambia de horario dentro de la semana
 * (Argentina no tiene horario de verano).
 */
export function lastWeeklyCutoff(now: Date, timeZone: string, cutoffMinute = SETTLEMENT_CUTOFF_MINUTE): Date {
  const floored = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
  const { weekday, minute } = localWeekdayMinute(new Date(floored), timeZone);
  const sinceMonday = ((weekday + 6) % 7) * 24 * 60 + minute;
  const sinceCutoff = (((sinceMonday - cutoffMinute) % WEEK_MINUTES) + WEEK_MINUTES) % WEEK_MINUTES;
  return new Date(floored - sinceCutoff * MINUTE_MS);
}

export const SettlementStatus = {
  /** Emitida, sin pagos, dentro del plazo. */
  PENDING: "PENDING",
  /** Con pagos parciales, dentro del plazo. */
  PARTIALLY_PAID: "PARTIALLY_PAID",
  PAID: "PAID",
  /** Venció con saldo pendiente. */
  OVERDUE: "OVERDUE",
} as const;
export type SettlementStatus = (typeof SettlementStatus)[keyof typeof SettlementStatus];

export function settlementStatus(s: { totalMinor: number; paidMinor: number; dueAt: Date }, now: Date): SettlementStatus {
  if (s.paidMinor >= s.totalMinor) return SettlementStatus.PAID;
  if (now.getTime() > s.dueAt.getTime()) return SettlementStatus.OVERDUE;
  return s.paidMinor > 0 ? SettlementStatus.PARTIALLY_PAID : SettlementStatus.PENDING;
}

export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = {
  PENDING: "Pendiente",
  PARTIALLY_PAID: "Pago parcial",
  PAID: "Pagada",
  OVERDUE: "Vencida",
};
