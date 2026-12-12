import { color as sharedColor, type ThemeTokens } from "@pedilo/ui";
import { useSyncExternalStore } from "react";
import { Appearance, useColorScheme } from "react-native";

import { kv } from "@/lib/storage";

/**
 * Paleta de Voyya (ADR 0074). Base blanca para que manden las fotos de comercios y productos.
 * - `primary` es la tinta: botones principales, selección y texto fuerte. La marca no va en los
 *   botones (como Uber Eats con su verde): la interfaz se mantiene sobria.
 * - `accent` (coral) es solo para señales chicas: ofertas, el contador del carrito, lo
 *   obligatorio. En claro es un coral más hondo que el de la marca, para que el texto se lea
 *   (4,8:1 sobre blanco); en oscuro, uno más claro sobre el carbón.
 * - `brand` (aqua) solo en sellos: «Nuevo», «Hecho en casa». El texto encima nunca es blanco.
 * - Verde y rojo de estado solo para «abierto/listo» y errores.
 * Sin sombras: las superficies se separan por color (`surface`) o por una línea (`border`).
 * Solo la app de clientes: la del repartidor sigue con la paleta de `@pedilo/ui`.
 */
export type Theme = ThemeTokens & { brand: string; brandSoft: string; brandInk: string };

const VOYYA = {
  light: { accent: "#CC3914", accentText: "#ffffff", accentSoft: "#fff2ec", brand: "#2AD4B4", brandSoft: "#ddf8f2", brandInk: "#00514e" },
  dark: { accent: "#ff6b42", accentText: "#151515", accentSoft: "#3a1a12", brand: "#2AD4B4", brandSoft: "#10302c", brandInk: "#5fe3c7" },
} as const;
const THEMES: Record<"light" | "dark", Theme> = {
  light: { ...sharedColor.light, ...VOYYA.light },
  dark: { ...sharedColor.dark, ...VOYYA.dark },
};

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
  return THEMES[useColorSchemeName()];
}

/**
 * Familias tipográficas. En los estilos se escribe `fontFamily: font.display` (títulos, precios,
 * marca) y el peso con `fontWeight`; el `Text` de `@/components/text` elige el archivo de fuente.
 * Sin `fontFamily`, el texto usa la familia de lectura.
 */
export { font, radius, space } from "@pedilo/ui";
