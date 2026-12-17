/**
 * Fotos en dos tamaños (ADR 0095). La grande se guarda como `nombre.l.webp` y la chica, para las
 * listas, como `nombre.s.webp`. Las subidas antes de eso no llevan la marca y tienen una sola.
 */
export const LARGE_PHOTO_SUFFIX = ".l.webp";
export const SMALL_PHOTO_SUFFIX = ".s.webp";

/**
 * Días que se guardan los comprobantes de transferencia (desde que se suben) y las fotos de
 * reclamos (desde que el reclamo se cierra). La política de privacidad lo dice: cambiarlos juntos.
 */
export const PRIVATE_PHOTO_RETENTION_DAYS = 60;

/** La versión chica de una foto (URL o ruta), o la misma si no tiene. */
export function thumbnailUrl<T extends string | null | undefined>(url: T): T {
  return (url?.endsWith(LARGE_PHOTO_SUFFIX) ? url.slice(0, -LARGE_PHOTO_SUFFIX.length) + SMALL_PHOTO_SUFFIX : url) as T;
}
