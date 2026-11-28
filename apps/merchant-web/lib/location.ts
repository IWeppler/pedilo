import type { MerchantDetail } from "@pedilo/api-client";

/**
 * El local del comercio. Por detrás es una sucursal: el panel trabaja con una sola (la activa, o
 * la primera si ninguna lo está) aunque la API admita varias.
 */
export function mainLocation(merchant: MerchantDetail) {
  return merchant.branches.find((b) => b.active) ?? merchant.branches[0];
}

/**
 * Coordenadas del local como las copia Google Maps («-29.2305, -61.7698»). Vacío = sin ubicación
 * (null); `undefined` = no se entiende. Hacen falta para las zonas por distancia (ADR 0037).
 */
export function parseCoords(raw: string): { lat: number; lng: number } | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return undefined;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { lat, lng };
}

export const formatCoords = (b: { lat: number | null; lng: number | null }) =>
  b.lat !== null && b.lng !== null ? `${b.lat.toFixed(6)}, ${b.lng.toFixed(6)}` : "";
