import type { AdminCourier } from "@pedilo/api-client";

export const COURIER_STATUS: Record<AdminCourier["status"], { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  PENDING_REVIEW: { label: "Para revisar", variant: "default" },
  APPROVED: { label: "Aprobado", variant: "secondary" },
  SUSPENDED: { label: "Suspendido", variant: "destructive" },
  REJECTED: { label: "Rechazado", variant: "outline" },
};
