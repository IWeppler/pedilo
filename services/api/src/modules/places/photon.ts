import { type LatLngPoint, type PlaceDetail, PlacesError, type PlacesProvider, type PlaceSuggestion, SEARCH_RADIUS_M } from "./client";

/**
 * Autocompletado con OpenStreetMap a través de Photon (ADR 0069): gratis y sin clave. Conoce bien
 * las calles de los pueblos pero tiene pocas alturas cargadas. Cuando el cliente escribió el número
 * y OSM solo tiene la calle, se sugiere «calle + número» sin marcar el punto (`precise: false`):
 * el cliente lo ubica en el mapa, como antes.
 *
 * Photon no tiene un pedido de «detalle»: cada sugerencia ya trae todo, así que el `placeId` lleva
 * los datos codificados y `details` solo los lee. Sin estado en el servidor.
 */
export function createPhotonPlaces(baseUrl: string): PlacesProvider {
  async function search(q: string, layers: string[], center: LatLngPoint | null): Promise<PhotonFeature[]> {
    const params = new URLSearchParams({ q, limit: "15", lang: "default" });
    for (const l of layers) params.append("layer", l);
    if (center) {
        params.set("lat", String(center.lat));
        params.set("lon", String(center.lng));
      params.set("location_bias_scale", "0.5");
      // Recuadro de la ciudad (± el radio): Photon busca solo ahí, no en todo el país.
      const dLat = SEARCH_RADIUS_M / 111_320;
      const dLng = dLat / Math.cos((center.lat * Math.PI) / 180);
      params.set("bbox", [center.lng - dLng, center.lat - dLat, center.lng + dLng, center.lat + dLat].map((v) => v.toFixed(5)).join(","));
    }
    const res = await fetch(`${baseUrl}/api/?${params}`, {
        headers: { "user-agent": "Voyya/1.0" },
        signal: AbortSignal.timeout(5_000),
      }).catch((err: unknown) => {
        throw new PlacesError(err instanceof Error ? err.message : "Sin respuesta de OpenStreetMap");
      });
    if (!res.ok) throw new PlacesError(`Photon: HTTP ${res.status}`);
    const json = (await res.json().catch(() => ({}))) as { features?: PhotonFeature[] };
    return json.features ?? [];
  }

  return {
    async autocomplete(input, { center }) {
      const match = /^(.*\D)\s+(\d{1,5})\s*$/.exec(input.trim());
      const typedStreet = match ? match[1]!.trim() : null;
      const typedNumber = match ? match[2]! : null;
      // Con número, OSM suele preferir una casa de otra calle parecida: se busca también la calle
      // sola y van primero las casas de la calle escrita, después esa calle con el número escrito.
      const [houses, streets] = await Promise.all([
        search(input, ["house", "street"], center),
        // Secundaria: si falla (el Photon público limita), quedan las de la búsqueda principal.
        typedStreet ? search(typedStreet, ["street"], center).catch(() => []) : Promise.resolve([]),
      ]);
      // Una casa solo si su calle es la escrita: si no, «Belgr» sugeriría la escuela Belgrano de otra calle.
      const wanted = normalize(typedStreet ?? input);
      const isHouse = (f: PhotonFeature) => f.properties.type === "house";
      const sameStreet = (f: PhotonFeature) => normalize(f.properties.street ?? "").includes(wanted);
      const features = [...houses.filter((f) => isHouse(f) && sameStreet(f)), ...streets, ...houses.filter((f) => !isHouse(f))];

      const seen = new Set<string>();
      const out: PlaceSuggestion[] = [];
      for (const f of features) {
        const detail = toDetail(f, typedNumber, center);
        if (!detail) continue;
        const secondary = [f.properties.city ?? f.properties.locality ?? f.properties.district, f.properties.state].filter(Boolean).join(", ") || null;
        // OSM parte cada calle en tramos: una sugerencia por calle y localidad.
        const key = `${normalize(detail.line)}|${normalize(secondary ?? "")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ placeId: encodePlaceId(detail), main: detail.line, secondary });
        if (out.length === 6) break;
      }
      return out;
    },

    async details(placeId) {
      return decodePlaceId(placeId);
    },

    async locateCity(name, province) {
      const features = await search(`${name}, ${province}`, ["city"], null);
      const city = features.find(
        (f) =>
          f.properties.countrycode === "AR" &&
          normalize(f.properties.name ?? "") === normalize(name) &&
          normalize(f.properties.state ?? "") === normalize(province),
      );
      const [lng, lat] = city?.geometry?.coordinates ?? [];
      return typeof lat === "number" && typeof lng === "number" ? { lat, lng } : null;
    },
  };
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties: {
    countrycode?: string;
    type?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    city?: string;
    locality?: string;
    district?: string;
    state?: string;
  };
}

function toDetail(f: PhotonFeature, typedNumber: string | null, center: LatLngPoint | null): PlaceDetail | null {
  const [lng, lat] = f.geometry?.coordinates ?? [];
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (f.properties.countrycode && f.properties.countrycode !== "AR") return null;
  if (center && distanceM(center, { lat, lng }) > SEARCH_RADIUS_M) return null;
  const p = f.properties;
  if (p.type === "house" && p.street && p.housenumber) {
    return { line: `${p.street} ${p.housenumber}`, hasStreetNumber: true, precise: true, lat, lng };
  }
  if (p.type === "street" && p.name) {
    return typedNumber
      ? { line: `${p.name} ${typedNumber}`, hasStreetNumber: true, precise: false, lat, lng }
      : { line: p.name, hasStreetNumber: false, precise: false, lat, lng };
  }
  return null;
}

/** Sin acentos ni mayúsculas: «Martín» y «martin» son la misma calle. */
function normalize(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function distanceM(a: LatLngPoint, b: LatLngPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** `osm.` + JSON en base64url: [línea, tiene altura, exacto, lat, lng]. */
export function encodePlaceId(d: PlaceDetail): string {
  return `osm.${Buffer.from(JSON.stringify([d.line, d.hasStreetNumber, d.precise, d.lat, d.lng])).toString("base64url")}`;
}

export function decodePlaceId(placeId: string): PlaceDetail | null {
  if (!placeId.startsWith("osm.")) return null;
  try {
    const v: unknown = JSON.parse(Buffer.from(placeId.slice(4), "base64url").toString("utf8"));
    if (!Array.isArray(v) || v.length !== 5) return null;
    const [line, hasStreetNumber, precise, lat, lng] = v as unknown[];
    if (typeof line !== "string" || !line.trim() || line.length > 200) return null;
    if (typeof hasStreetNumber !== "boolean" || typeof precise !== "boolean") return null;
    if (typeof lat !== "number" || typeof lng !== "number" || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { line: line.trim(), hasStreetNumber, precise, lat, lng };
  } catch {
    return null;
  }
}
