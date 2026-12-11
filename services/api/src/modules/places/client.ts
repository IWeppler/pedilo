/**
 * Autocompletado de direcciones (ADR 0069), detrás de una interfaz: los tests usan uno falso y se
 * puede cambiar de proveedor sin tocar las apps. La clave queda en el servidor.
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
  lat: number;
  lng: number;
}

export interface PlacesProvider {
  /** `center`: busca cerca de la ciudad (radio fijo). `session`: agrupa la búsqueda y el detalle en un cobro. */
  autocomplete(input: string, opts: { session: string; center: LatLngPoint | null }): Promise<PlaceSuggestion[]>;
  details(placeId: string, session: string): Promise<PlaceDetail | null>;
}

export class PlacesError extends Error {}

const API = "https://places.googleapis.com/v1";
/** Radio de búsqueda alrededor de la ciudad: alcanza para el pueblo y sus alrededores. */
const RADIUS_M = 20_000;

interface GoogleComponent {
  longText?: string;
  types?: string[];
}

/** Google Places API (New): Autocomplete y Place Details con campos básicos (ubicación y dirección). */
export function createGooglePlaces(apiKey: string): PlacesProvider {
  async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) }).catch((err: unknown) => {
      throw new PlacesError(err instanceof Error ? err.message : "Sin respuesta de Google Places");
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const message = (json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`;
      throw new PlacesError(`Google Places: ${message}`);
    }
    return json;
  }

  return {
    async autocomplete(input, { session, center }) {
      const json = await call(`${API}/places:autocomplete`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
          "x-goog-fieldmask": "suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat",
        },
        body: JSON.stringify({
          input,
          sessionToken: session,
          languageCode: "es",
          regionCode: "ar",
          includedRegionCodes: ["ar"],
          ...(center && {
            locationRestriction: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: RADIUS_M } },
          }),
        }),
      });
      const suggestions = (json.suggestions ?? []) as Array<{
        placePrediction?: { placeId?: string; structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } } };
      }>;
      return suggestions.flatMap(({ placePrediction: p }) =>
        p?.placeId && p.structuredFormat?.mainText?.text
          ? [{ placeId: p.placeId, main: p.structuredFormat.mainText.text, secondary: p.structuredFormat.secondaryText?.text ?? null }]
          : [],
      );
    },

    async details(placeId, session) {
      const params = new URLSearchParams({ languageCode: "es", regionCode: "ar", sessionToken: session });
      const json = await call(`${API}/places/${encodeURIComponent(placeId)}?${params}`, {
        headers: { "x-goog-api-key": apiKey, "x-goog-fieldmask": "location,addressComponents,formattedAddress" },
      });
      const location = json.location as { latitude?: number; longitude?: number } | undefined;
      if (typeof location?.latitude !== "number" || typeof location.longitude !== "number") return null;
      const components = (json.addressComponents ?? []) as GoogleComponent[];
      const part = (type: string) => components.find((c) => c.types?.includes(type))?.longText?.trim() || null;
      const route = part("route");
      const number = part("street_number");
      const formatted = typeof json.formattedAddress === "string" ? json.formattedAddress.split(",")[0]!.trim() : "";
      const line = route ? (number ? `${route} ${number}` : route) : formatted;
      if (!line) return null;
      return { line, hasStreetNumber: Boolean(route && number), lat: location.latitude, lng: location.longitude };
    },
  };
}
