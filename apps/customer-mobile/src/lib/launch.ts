import { useSyncExternalStore } from "react";

/**
 * Aviso de que la primera pantalla ya tiene qué mostrar (ADR 0074). La entrada de marca espera esto
 * para salir: así se va sobre contenido real y no sobre un indicador de carga.
 */
let ready = false;
const listeners = new Set<() => void>();

export function markLaunchReady() {
  if (ready) return;
  ready = true;
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useLaunchReady(): boolean {
  return useSyncExternalStore(subscribe, () => ready, () => false);
}
