/** Un punto en el mapa, como texto y elegido entre sugerencias (ADR 0081). */
export interface MapPoint {
  lat: number;
  lng: number;
}

/**
 * Coordenadas como las copia Google Maps («-29.2305, -61.7698»). Vacío = sin ubicación (null);
 * `undefined` = no se entiende. Hacen falta para las zonas por distancia (ADR 0037).
 */
export function parsePoint(raw: string): MapPoint | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return undefined;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { lat, lng };
}

export const formatPoint = (p: MapPoint | null): string => (p ? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}` : "");

const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** La primera sugerencia de esa ciudad (`secondary` es «Tostado, Santa Fe»); si no hay, null. */
export function pickPlace<T extends { secondary: string | null }>(suggestions: T[], cityName: string): T | null {
  const city = normalize(cityName);
  return suggestions.find((s) => normalize((s.secondary ?? "").split(",")[0]!) === city) ?? null;
}
