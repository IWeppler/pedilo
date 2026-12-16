/**
 * Autocompletado de direcciones (ADR 0069), detrás de una interfaz: los tests usan uno falso y se
 * puede cambiar de proveedor sin tocar las apps. Hoy: OpenStreetMap (`photon.ts`). Google Places
 * queda comentado en `google.ts` hasta probarlo.
 */

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface PlaceSuggestion {
  placeId: string;
  /** «San Martín 123» o «Hospital Regional». */
  main: string;
  /** «Tostado, Santa Fe». */
  secondary: string | null;
}

export interface PlaceDetail {
  /** Calle y número, listos para el campo de dirección. */
  line: string;
  /** Sin altura (solo la calle) el punto no sirve para entregar: el cliente la completa. */
  hasStreetNumber: boolean;
  /**
   * El punto es la puerta (la altura está en el mapa). Si no, es la calle o un punto cercano:
   * la app no lo marca y el cliente lo ubica en el mapa.
   */
  precise: boolean;
  lat: number;
  lng: number;
}

export interface PlacesProvider {
  /** `center`: busca cerca de la ciudad (radio fijo). `session`: agrupa la búsqueda y el detalle en un cobro (Google). */
  autocomplete(input: string, opts: { session: string; center: LatLngPoint | null }): Promise<PlaceSuggestion[]>;
  details(placeId: string, session: string): Promise<PlaceDetail | null>;
  /** Centro de una ciudad argentina, para buscar cerca cuando todavía no hay comercios ubicados. */
  locateCity(name: string, province: string): Promise<LatLngPoint | null>;
}

export class PlacesError extends Error {}

/** Radio de búsqueda alrededor de la ciudad: alcanza para el pueblo y sus alrededores. */
export const SEARCH_RADIUS_M = 20_000;
