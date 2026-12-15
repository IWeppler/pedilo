import { isOrderFinal, type OrderStatus } from "@pedilo/domain";

// ---------------------------------------------------------------------------
// Colores por estado: el borde izquierdo de la card y su etiqueta. Se leen de un vistazo.
// ---------------------------------------------------------------------------

type Tone =
  "new" | "accepted" | "preparing" | "ready" | "out" | "done" | "failed";

export const TONE: Record<Tone, { border: string; badge: string; dot: string }> = {
  new: {
    border: "border-l-red-500",
    badge: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
    dot: "bg-red-500",
  },
  accepted: {
    border: "border-l-sky-500",
    badge: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
    dot: "bg-sky-500",
  },
  preparing: {
    border: "border-l-amber-500",
    badge: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
    dot: "bg-amber-500",
  },
  ready: {
    border: "border-l-emerald-500",
    badge:
      "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
    dot: "bg-emerald-500",
  },
  out: {
    border: "border-l-violet-500",
    badge:
      "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
    dot: "bg-violet-500",
  },
  done: {
    border: "border-l-border",
    badge: "bg-muted text-muted-foreground",
    dot: "bg-muted-foreground",
  },
  failed: {
    border: "border-l-destructive/60",
    badge: "bg-destructive/10 text-destructive",
    dot: "bg-destructive",
  },
};

export function toneOf(status: OrderStatus): Tone {
  switch (status) {
    case "PLACED":
      return "new";
    case "ACCEPTED":
      return "accepted";
    case "PREPARING":
      return "preparing";
    case "READY":
    case "READY_FOR_PICKUP":
      return "ready";
    case "PICKED_UP_BY_COURIER":
      return "out";
    case "REJECTED":
    case "CANCELLED":
    case "DELIVERY_FAILED":
      return "failed";
    default:
      return isOrderFinal(status) ? "done" : "accepted";
  }
}

/** Columnas del tablero, en el orden en que avanza un pedido. */
export const COLUMNS: Array<{ key: string; title: string; tones: Tone[] }> = [
  { key: "new", title: "Nuevos", tones: ["new"] },
  { key: "kitchen", title: "En cocina", tones: ["accepted", "preparing"] },
  { key: "ready", title: "Listos", tones: ["ready"] },
  { key: "out", title: "En camino", tones: ["out"] },
];

/** Columna donde va un pedido en ese estado; null si ya salió del tablero. */
export const columnOf = (status: OrderStatus): string | null =>
  COLUMNS.find((c) => c.tones.includes(toneOf(status)))?.key ?? null;
