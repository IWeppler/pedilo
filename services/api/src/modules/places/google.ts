/*
 * Google Places API (New), ADR 0069. COMENTADO hasta probarlo: pide habilitar la facturación en
 * Google Cloud (con un pago por adelantado). Para activarlo:
 *   1. Descomentar este archivo.
 *   2. En config.ts, volver a leer GOOGLE_PLACES_API_KEY.
 *   3. En server.ts, usar createGooglePlaces(...) en vez de createPhotonPlaces(...).
 *   4. Volver a habilitar el test «cliente de Google Places» en test/places.test.ts.
 */
// import { type PlacesProvider, PlacesError, SEARCH_RADIUS_M } from "./client";
//
// const API = "https://places.googleapis.com/v1";
//
// interface GoogleComponent {
//   longText?: string;
//   types?: string[];
// }
//
// /** Google Places API (New): Autocomplete y Place Details con campos básicos (ubicación y dirección). */
// export function createGooglePlaces(apiKey: string): PlacesProvider {
//   async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
//     const res = await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) }).catch((err: unknown) => {
//       throw new PlacesError(err instanceof Error ? err.message : "Sin respuesta de Google Places");
//     });
//     const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
//     if (!res.ok) {
//       const message = (json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`;
//       throw new PlacesError(`Google Places: ${message}`);
//     }
//     return json;
//   }
//
//   return {
//     async autocomplete(input, { session, center }) {
//       const json = await call(`${API}/places:autocomplete`, {
//         method: "POST",
//         headers: {
//           "content-type": "application/json",
//           "x-goog-api-key": apiKey,
//           "x-goog-fieldmask": "suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat",
//         },
//         body: JSON.stringify({
//           input,
//           sessionToken: session,
//           languageCode: "es",
//           regionCode: "ar",
//           includedRegionCodes: ["ar"],
//           ...(center && {
//             locationRestriction: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: SEARCH_RADIUS_M } },
//           }),
//         }),
//       });
//       const suggestions = (json.suggestions ?? []) as Array<{
//         placePrediction?: { placeId?: string; structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } } };
//       }>;
//       return suggestions.flatMap(({ placePrediction: p }) =>
//         p?.placeId && p.structuredFormat?.mainText?.text
//           ? [{ placeId: p.placeId, main: p.structuredFormat.mainText.text, secondary: p.structuredFormat.secondaryText?.text ?? null }]
//           : [],
//       );
//     },
//
//     async details(placeId, session) {
//       const params = new URLSearchParams({ languageCode: "es", regionCode: "ar", sessionToken: session });
//       const json = await call(`${API}/places/${encodeURIComponent(placeId)}?${params}`, {
//         headers: { "x-goog-api-key": apiKey, "x-goog-fieldmask": "location,addressComponents,formattedAddress" },
//       });
//       const location = json.location as { latitude?: number; longitude?: number } | undefined;
//       if (typeof location?.latitude !== "number" || typeof location.longitude !== "number") return null;
//       const components = (json.addressComponents ?? []) as GoogleComponent[];
//       const part = (type: string) => components.find((c) => c.types?.includes(type))?.longText?.trim() || null;
//       const route = part("route");
//       const number = part("street_number");
//       const formatted = typeof json.formattedAddress === "string" ? json.formattedAddress.split(",")[0]!.trim() : "";
//       const line = route ? (number ? `${route} ${number}` : route) : formatted;
//       if (!line) return null;
//       return { line, hasStreetNumber: Boolean(route && number), precise: Boolean(route && number), lat: location.latitude, lng: location.longitude };
//     },
//   };
// }
