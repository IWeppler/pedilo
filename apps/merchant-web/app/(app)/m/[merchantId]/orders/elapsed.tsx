"use client";

import { useSyncExternalStore } from "react";

const STEP_MS = 30_000;

function subscribe(onChange: () => void) {
  const id = window.setInterval(onChange, STEP_MS);
  return () => window.clearInterval(id);
}
// Redondeado a 30 s: el snapshot es estable entre renders.
const getSnapshot = () => Math.floor(Date.now() / STEP_MS) * STEP_MS;
const getServerSnapshot = () => null;

/** Con `warn`, a partir de estos minutos el tiempo se pinta: el pedido viene demorado. */
const SLOW_MINUTES = 30;
const LATE_MINUTES = 45;

/**
 * "Recién" / "Hace 12 min" / "Hace 1 h 5 min", calculado en el navegador y actualizado cada 30
 * segundos. Con `warn` se pone ámbar a los 30 min y rojo a los 45.
 */
export function Elapsed({ since, warn = false }: { since: string; warn?: boolean }) {
  const now = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (now === null) return null;
  const minutes = Math.max(
    0,
    Math.round((now - new Date(since).getTime()) / 60_000),
  );
  const text =
    minutes === 0
      ? "Recién"
      : minutes < 60
        ? `Hace ${minutes} min`
        : `Hace ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  if (!warn || minutes < SLOW_MINUTES) return <>{text}</>;
  return (
    <span
      className={
        minutes >= LATE_MINUTES
          ? "font-semibold text-red-700 dark:text-red-300"
          : "font-medium text-amber-700 dark:text-amber-300"
      }
    >
      {text}
    </span>
  );
}
