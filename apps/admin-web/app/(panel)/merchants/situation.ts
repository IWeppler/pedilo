import type { DirectoryMerchant } from "@pedilo/api-client";

export type Situation = DirectoryMerchant["situation"];

type Variant = "default" | "secondary" | "destructive" | "outline";

/** Dónde está parado cada comercio, en el orden en que pasa. */
export const SITUATIONS: Record<Situation, { label: string; variant: Variant }> = {
  INTERESTED: { label: "Interesado", variant: "outline" },
  DRAFT: { label: "Registro sin terminar", variant: "outline" },
  PENDING_REVIEW: { label: "Para revisar", variant: "default" },
  LISTED: { label: "En la app", variant: "secondary" },
  NO_CARD: { label: "Falta Mercado Pago", variant: "destructive" },
  DEBT_PAUSED: { label: "Pausado por deuda", variant: "destructive" },
  SUSPENDED: { label: "Suspendido", variant: "destructive" },
  REJECTED: { label: "Rechazado", variant: "outline" },
};

export const FEE_STATUS: Record<NonNullable<DirectoryMerchant["fee"]>["status"], string> = {
  NOT_ENROLLED: "Sin acuerdo",
  PENDING: "Pendiente",
  PARTIALLY_PAID: "Pago parcial",
  PAID: "Pagada",
  OVERDUE: "Vencida",
};
