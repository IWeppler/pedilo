import { color as sharedColor, type ThemeTokens } from "@pedilo/ui";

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
 * La app se ve siempre en claro, sin importar el tema del teléfono (`userInterfaceStyle: "light"`
 * en app.json). La paleta oscura queda lista por si más adelante se ofrece como opción.
 */
export const colorScheme: "light" | "dark" = "light";

export function useTheme(): Theme {
  return sharedColor[colorScheme];
}


/**
 * Familias tipográficas. En los estilos se escribe `fontFamily: font.display` (títulos, precios,
 * marca) y el peso con `fontWeight`; el `Text` de `@/components/text` elige el archivo de fuente.
 * Sin `fontFamily`, el texto usa la familia de lectura.
 */
export { font, radius, space } from "@pedilo/ui";

