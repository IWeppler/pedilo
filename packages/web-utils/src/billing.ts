/** Textos de planes y comisiones (ADR 0012), compartidos por el panel del comercio y el admin. */

export const PLAN_LABELS: Record<"EMPRENDEDOR" | "NEGOCIO" | "PRO", string> = {
  EMPRENDEDOR: "Emprendedor",
  NEGOCIO: "Negocio",
  PRO: "Pro",
};

export const SETTLEMENT_PAYMENT_METHOD_LABELS: Record<"TRANSFER" | "CASH" | "OTHER" | "MERCADO_PAGO", string> = {
  TRANSFER: "Transferencia",
  CASH: "Efectivo",
  OTHER: "Otro",
  /** Lo pagó el comercio desde su panel (ADR 0068). */
  MERCADO_PAGO: "Mercado Pago",
};

/** "2026-12" → "diciembre de 2026". */
export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
}

/** ISO → "lunes 14 de diciembre" (hora de Argentina). */
export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(iso));
}

export const COMMISSION_ENTRY_LABELS: Record<"ACCRUED" | "ADJUSTMENT" | "PROMO_CREDIT" | "AD_FEE" | "SERVICE_FEE", string> = {
  ACCRUED: "Comisión",
  ADJUSTMENT: "Ajuste",
  PROMO_CREDIT: "Promo de Pedilo (crédito)",
  AD_FEE: "Publicidad",
  SERVICE_FEE: "Tarifa de servicio cobrada",
};

/** 400 → "4%", 280 → "2,8%", 250 → "2,5%". */
export function formatBps(bps: number): string {
  return `${(bps / 100).toLocaleString("es-AR", { maximumFractionDigits: 2 })}%`;
}

/** 135 → "2 h 15 min", 40 → "40 min", null → "—". */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "—";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
