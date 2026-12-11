import { color as sharedColor, type ThemeTokens } from "@pedilo/ui";
import { useSyncExternalStore } from "react";
import { Appearance, useColorScheme } from "react-native";

import { kv } from "@/lib/storage";

/**
 * Paleta de Pedilo. Base blanca para que manden las fotos de comercios y productos.
 * - `primary` es la tinta: botones principales, selección y texto fuerte.
 * - `accent` (rojo tomate) es solo para señales chicas: la marca, el contador del carrito,
 *   lo obligatorio. Nunca para fondos grandes.
 * - Verde y rojo de estado solo para «abierto/listo» y errores.
 * Sin sombras: las superficies se separan por color (`surface`) o por una línea (`border`).
 */
export type Theme = ThemeTokens;

/**
 * Modo oscuro (ADR 0073): por defecto sigue al celular; en «Cuenta» se puede fijar claro u
 * oscuro. `Appearance.setColorScheme` cambia el tema de toda la app, también lo nativo (teclado,
 * alertas, barra de estado en «auto»).
 */
export type AppearancePreference = "system" | "light" | "dark";

const KEY = "pedilo.appearance";
let preference: AppearancePreference = "system";
const listeners = new Set<() => void>();

function apply(next: AppearancePreference) {
  preference = next;
  // En la web no existe: ahí manda el sistema.
  try {
    Appearance.setColorScheme?.(next === "system" ? "unspecified" : next);
  } catch {
    // Sin el módulo nativo (tests, web): se ignora.
  }
  for (const l of listeners) l();
}

/** Al abrir la app: aplica la preferencia guardada. */
export async function loadAppearance(): Promise<void> {
  const saved = await kv.get(KEY).catch(() => null);
  if (saved === "light" || saved === "dark") apply(saved);
}

export function setAppearance(next: AppearancePreference): void {
  apply(next);
  void kv.set(KEY, next).catch(() => undefined);
}

export function useAppearance(): AppearancePreference {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => preference,
  );
}

/** «light» o «dark», ya resuelto con la preferencia. */
export function useColorSchemeName(): "light" | "dark" {
  return useColorScheme() === "dark" ? "dark" : "light";
}

export function useTheme(): Theme {
  return sharedColor[useColorSchemeName()];
}

/**
 * Familias tipográficas. En los estilos se escribe `fontFamily: font.display` (títulos, precios,
 * marca) y el peso con `fontWeight`; el `Text` de `@/components/text` elige el archivo de fuente.
 * Sin `fontFamily`, el texto usa la familia de lectura.
 */
export { font, radius, space } from "@pedilo/ui";
