/** Un punto en el mapa (grados decimales, WGS84). */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Distancia en línea recta (fórmula del haversine), en metros. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Punto de entrega marcado por el cliente (ADR 0023): si la sucursal tiene ubicación, el pin no
 * puede quedar más lejos que esto (evita un pin soltado en otra ciudad por error).
 */
export const MAX_DROPOFF_DISTANCE_M = 30_000;

/** Una zona de envío vista por su alcance: sin `maxDistanceM` no tiene radio (ADR 0037). */
export interface ZoneReach {
  id: string;
  maxDistanceM: number | null;
}

/**
 * Qué zonas cubren un punto de entrega (ADR 0037). Si alguna zona tiene radio, manda la distancia
 * desde la sucursal: entran las que llegan hasta ahí, de la más chica a la más grande (las sin radio
 * al final). Sin ningún radio, todas valen y el cliente elige.
 *
 * - `needsLocation`: hay radios pero falta la ubicación de la sucursal o del cliente; no se puede decidir.
 * - `covering` vacío con `needsLocation` false: el punto queda fuera de todas las zonas.
 */
export function zonesForDropoff<Z extends ZoneReach>(
  zones: Z[],
  branch: LatLng | null,
  dropoff: LatLng | null,
): { covering: Z[]; distanceM: number | null; needsLocation: boolean } {
  const withRadius = zones.some((z) => z.maxDistanceM !== null);
  if (!withRadius) return { covering: zones, distanceM: null, needsLocation: false };
  if (!branch) return { covering: zones, distanceM: null, needsLocation: false };
  if (!dropoff) return { covering: [], distanceM: null, needsLocation: true };
  const distanceM = distanceMeters(branch, dropoff);
  const covering = zones
    .filter((z) => z.maxDistanceM === null || distanceM <= z.maxDistanceM)
    .sort((a, b) => (a.maxDistanceM ?? Infinity) - (b.maxDistanceM ?? Infinity));
  return { covering, distanceM, needsLocation: false };
}
