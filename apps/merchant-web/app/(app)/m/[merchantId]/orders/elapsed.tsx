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

/** Pasado el tiempo esperado en un 50%, la demora ya es seria. */
const LATE_FACTOR = 1.5;

/**
 * «Aceptado hace 12 min»: cuánto lleva el pedido en la etapa en la que está, calculado en el
 * navegador y actualizado cada 30 segundos. Con `budget` (los minutos que se espera que dure la
 * etapa) se pone ámbar al cumplirlo y rojo al pasarlo en un 50%; sin `budget`, siempre gris.
 */
export function Elapsed({
  since,
  prefix,
  budget = null,
}: {
  since: string;
  /** «Entró», «Aceptado», «Listo», «Salió». */
  prefix: string;
  budget?: number | null;
}) {
  const now = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (now === null) return null;
  const minutes = Math.max(0, Math.round((now - new Date(since).getTime()) / 60_000));
  const ago =
    minutes === 0
      ? "recién"
      : minutes < 60
        ? `hace ${minutes} min`
        : `hace ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  const text = `${prefix} ${ago}`;
  if (budget === null || minutes < budget) return <>{text}</>;
  const late = minutes >= budget * LATE_FACTOR;
  return (
    <span
      className={late ? "font-semibold text-red-700 dark:text-red-300" : "font-medium text-amber-700 dark:text-amber-300"}
      title={`Se espera que esta etapa tarde unos ${budget} min`}
    >
      {text}
    </span>
  );
}
