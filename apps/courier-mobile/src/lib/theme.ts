import { color as sharedColor, type ThemeTokens } from "@pedilo/ui";

/**
 * Paleta de Pedilo, la misma de la app del cliente. Base blanca y tinta.
 * - `primary` es la tinta: botones principales, selección y texto fuerte.
 * - `accent` (rojo tomate) es solo para señales chicas: la marca, el contador del carrito,
 *   lo que pide atención (efectivo a cobrar, ofertas nuevas). Nunca para fondos grandes.
 * - Verde y rojo de estado solo para «abierto/listo» y errores.
 * Sin sombras: las superficies se separan por color (`surface`) o por una línea (`border`).
 */
export type Theme = ThemeTokens;

/**
 * La app se ve siempre en claro, sin importar el tema del teléfono (`userInterfaceStyle: "light"`
 * en app.json). La paleta oscura queda lista por si más adelante se ofrece como opción.
 */
export const colorScheme: "light" | "dark" = "light";

export function useTheme(): Theme {
  return sharedColor[colorScheme];
}

export { font, radius, space } from "@pedilo/ui";

/**
 * Familias tipográficas. En los estilos se escribe `fontFamily: font.display` (títulos, precios,
 * marca) y el peso con `fontWeight`; el `Text` de `@/components/text` elige el archivo de fuente.
 * Sin `fontFamily`, el texto usa la familia de lectura.
 */

