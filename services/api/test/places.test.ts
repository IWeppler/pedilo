import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { branches } from "../src/db/schema";
import { PlacesError, type PlacesProvider } from "../src/modules/places/client";
import { createPhotonPlaces, decodePlaceId } from "../src/modules/places/photon";
import { bearer, createTestContext, type TestContext } from "./helpers";

const calls = { autocomplete: [] as Array<{ input: string; center: unknown }>, details: 0, cities: [] as string[] };
let failNext = false;
const fake: PlacesProvider = {
  async autocomplete(input, { center }) {
    calls.autocomplete.push({ input, center });
    if (failNext) {
      failNext = false;
      throw new PlacesError("caído");
    }
    return [{ placeId: "p-1", main: "San Martín 123", secondary: "Tostado, Santa Fe" }];
  },
  async locateCity(name, province) {
    calls.cities.push(`${name}, ${province}`);
    if (name === "Villa Minetti") throw new PlacesError("caído");
    return { lat: -28.95, lng: -62.12 };
  },
  async details(placeId) {
    calls.details++;
    if (placeId === "p-calle") return { line: "San Martín", hasStreetNumber: false, precise: false, lat: -29.23, lng: -61.76 };
    return placeId === "p-1" ? { line: "San Martín 123", hasStreetNumber: true, precise: true, lat: -29.232, lng: -61.769 } : null;
  },
};

let ctx: TestContext;
let token: string;
let cityId: string;
const session = "sesion-de-prueba-123";
const get = (url: string, auth = true) => ctx.app.inject({ method: "GET", url, headers: auth ? bearer(token) : {} });

beforeAll(async () => {
  ctx = await createTestContext({}, { places: fake });
  token = await ctx.customerToken();
  const admin = await ctx.adminToken();
  const owner = (await ctx.tokenFor()).token;
  const post = (url: string, t: string, payload: Record<string, unknown>) =>
    ctx.app.inject({ method: "POST", url, headers: bearer(t), payload });
  cityId = (await post("/v1/admin/cities", admin, { name: "Tostado", province: "Santa Fe" })).json().id;
  const rubro = (await post("/v1/admin/categories", admin, { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" })).json().id;
  const merchantId = (
    await post("/v1/merchants", owner, { displayName: "La Esquina", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" })
  ).json().id;
  const branchId = (await post(`/v1/merchants/${merchantId}/branches`, owner, { name: "Centro", cityId, addressLine: "San Martín 1", acceptsPickup: true })).json().id;
  await ctx.db.update(branches).set({ lat: -29.2, lng: -61.8 }).where(eq(branches.id, branchId));
});
afterAll(() => ctx.close());

describe("autocompletado de direcciones", () => {
  it("no pide cuenta (ADR 0072), pero sí una sesión de búsqueda válida", async () => {
    expect((await get(`/v1/places/autocomplete?q=San%20Mart&citySlug=tostado&session=${session}`, false)).statusCode).toBe(200);
    expect((await get("/v1/places/autocomplete?q=san&session=no")).statusCode).toBe(400);
    expect((await get(`/v1/places/autocomplete?q=sa&session=${session}`)).statusCode).toBe(400);
  });

  it("busca cerca de la ciudad y guarda la respuesta un rato", async () => {
    const res = await get(`/v1/places/autocomplete?q=San%20Mart&citySlug=tostado&session=${session}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().suggestions).toEqual([{ placeId: "p-1", main: "San Martín 123", secondary: "Tostado, Santa Fe" }]);
    expect(calls.autocomplete.at(-1)).toEqual({ input: "San Mart", center: { lat: -29.2, lng: -61.8 } });
    const before = calls.autocomplete.length;
    await get(`/v1/places/autocomplete?q=san%20mart&citySlug=tostado&session=${session}`);
    expect(calls.autocomplete.length).toBe(before);
  });

  it("sin ciudad (o sin sucursales con ubicación) busca en todo el país", async () => {
    await get(`/v1/places/autocomplete?q=Belgrano&session=${session}`);
    expect(calls.autocomplete.at(-1)).toEqual({ input: "Belgrano", center: null });
  });

  it("devuelve el centro de la ciudad, para abrir el mapa ahí si no aparece la dirección", async () => {
    const res = await get(`/v1/places/autocomplete?q=San%20Mart&citySlug=tostado&session=${session}`);
    expect(res.json().center).toEqual({ lat: -29.2, lng: -61.8 });
    expect((await get(`/v1/places/autocomplete?q=Belgrano&session=${session}`)).json().center).toBeNull();
  });

  it("primer comercio de una ciudad: ubica la ciudad en el mapa en vez de buscar en todo el país", async () => {
    const admin = await ctx.adminToken();
    const city = (name: string) =>
      ctx.app.inject({ method: "POST", url: "/v1/admin/cities", headers: bearer(admin), payload: { name, province: "Santa Fe" } });
    const slug = (await city("Gato Colorado")).json().slug;
    const res = await get(`/v1/places/autocomplete?q=Mitre&citySlug=${slug}&session=${session}`);
    expect(calls.cities).toEqual(["Gato Colorado, Santa Fe"]);
    expect(calls.autocomplete.at(-1)).toEqual({ input: "Mitre", center: { lat: -28.95, lng: -62.12 } });
    expect(res.json().center).toEqual({ lat: -28.95, lng: -62.12 });

    // Si no se puede ubicar la ciudad, la búsqueda sigue como antes.
    const other = (await city("Villa Minetti")).json().slug;
    const fallback = await get(`/v1/places/autocomplete?q=Mitre&citySlug=${other}&session=${session}`);
    expect(fallback.statusCode).toBe(200);
    expect(fallback.json().center).toBeNull();
  });

  it("el detalle trae calle, número y ubicación; sin altura lo avisa", async () => {
    expect((await get(`/v1/places/details?placeId=p-1&session=${session}`)).json()).toEqual({
      line: "San Martín 123",
      hasStreetNumber: true,
      precise: true,
      lat: -29.232,
      lng: -61.769,
    });
    expect((await get(`/v1/places/details?placeId=p-calle&session=${session}`)).json()).toMatchObject({ hasStreetNumber: false });
    expect((await get(`/v1/places/details?placeId=otro&session=${session}`)).statusCode).toBe(404);
  });

  it("si Google no responde, 503 para que la app deje escribir a mano", async () => {
    failNext = true;
    const res = await get(`/v1/places/autocomplete?q=Rivadavia&session=${session}`);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.details.reason).toBe("UPSTREAM");
  });
});

describe("sin proveedor configurado", () => {
  it("responde 503 NOT_CONFIGURED", async () => {
    const bare = await createTestContext();
    const res = await bare.app.inject({
      method: "GET",
      url: `/v1/places/autocomplete?q=San%20Martin&session=${session}`,
      headers: bearer(await bare.customerToken()),
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.details.reason).toBe("NOT_CONFIGURED");
    await bare.close();
  });
});

describe("cliente de OpenStreetMap (Photon)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const feature = (props: Record<string, unknown>, lat: number, lng: number) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: { countrycode: "AR", city: "Tostado", state: "Santa Fe", ...props },
  });

  it("con número: primero la casa de esa calle, después la calle con el número escrito; cerca de la ciudad y sin repetir", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      const withHouses = url.includes("layer=house");
      const features = withHouses
        ? [
            feature({ type: "house", street: "25 de Mayo", housenumber: "2424", name: "Escuela San Martín" }, -29.233, -61.77), // otra calle
            feature({ type: "house", street: "San Martín", housenumber: "450" }, -29.2318, -61.7707),
            feature({ type: "house", street: "San Martín", housenumber: "450", city: "Hersilia" }, -29.999, -61.841), // a 85 km
            feature({ type: "house", street: "San Martín", housenumber: "10", countrycode: "PY" }, -29.23, -61.77),
          ]
        : [
            feature({ type: "street", name: "San Martín" }, -29.235, -61.77),
            feature({ type: "street", name: "San Martin" }, -29.236, -61.771), // otro tramo, sin acento
            feature({ type: "street", name: "Beto Martín" }, -29.24, -61.777),
          ];
      return new Response(JSON.stringify({ features }), { status: 200 });
    });
    const photon = createPhotonPlaces("https://photon.test");
    const suggestions = await photon.autocomplete("san martin 450", { session, center: { lat: -29.2, lng: -61.8 } });
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("https://photon.test/api/?q=san+martin+450");
    expect(urls[0]).toContain("bbox=");
    expect(urls[1]).toContain("q=san+martin&");
    expect(suggestions.map((s) => [s.main, s.secondary])).toEqual([
      ["San Martín 450", "Tostado, Santa Fe"],
      ["Beto Martín 450", "Tostado, Santa Fe"],
    ]);
    // La primera es la casa (punto exacto); la calle con el número escrito se deduplica con ella.
    expect(await photon.details(suggestions[0]!.placeId, session)).toEqual({
      line: "San Martín 450",
      hasStreetNumber: true,
      precise: true,
      lat: -29.2318,
      lng: -61.7707,
    });
    expect(await photon.details(suggestions[1]!.placeId, session)).toMatchObject({ hasStreetNumber: true, precise: false });
  });

  it("sin número escrito, la calle sola pide la altura", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ features: [feature({ type: "street", name: "Belgrano" }, -29.23, -61.77)] })));
    const [s] = await createPhotonPlaces("https://photon.test").autocomplete("belgrano", { session, center: null });
    expect(decodePlaceId(s!.placeId)).toMatchObject({ line: "Belgrano", hasStreetNumber: false, precise: false });
  });

  it("un placeId inventado o roto no es una dirección", () => {
    expect(decodePlaceId("otro")).toBeNull();
    expect(decodePlaceId("osm.no-es-json")).toBeNull();
    expect(decodePlaceId(`osm.${Buffer.from(JSON.stringify(["X", true, true, 200, 0])).toString("base64url")}`)).toBeNull();
  });

  it("ubica una ciudad por nombre, solo si es de esa provincia", async () => {
    let url = "";
    vi.stubGlobal("fetch", async (u: string) => {
      url = u;
      return new Response(
        JSON.stringify({
          features: [
            feature({ type: "city", name: "San Cristóbal", state: "Táchira", countrycode: "VE" }, 7.77, -72.22),
            feature({ type: "city", name: "San Cristóbal", state: "Santa Fe" }, -30.31, -61.24),
          ],
        }),
      );
    });
    const photon = createPhotonPlaces("https://photon.test");
    expect(await photon.locateCity("San Cristobal", "Santa Fe")).toEqual({ lat: -30.31, lng: -61.24 });
    expect(url).toContain("layer=city");
    expect(await photon.locateCity("San Cristobal", "Chaco")).toBeNull();
  });

  it("si Photon falla es un PlacesError", async () => {
    vi.stubGlobal("fetch", async () => new Response("caído", { status: 502 }));
    await expect(createPhotonPlaces("https://photon.test").autocomplete("san martin", { session, center: null })).rejects.toThrow(PlacesError);
  });
});

/*
 * Google Places: comentado junto con modules/places/google.ts hasta probarlo. Al activarlo,
 * importar createGooglePlaces de "../src/modules/places/google" y descomentar.
 *
 * describe("cliente de Google Places", () => {
 *   afterEach(() => vi.unstubAllGlobals());
 *
 *   it("pide sugerencias en Argentina, cerca de la ciudad, y lee calle y número del detalle", async () => {
 *     const requests: Array<{ url: string; init: RequestInit }> = [];
 *     vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
 *       requests.push({ url, init });
 *       const body = url.includes(":autocomplete")
 *         ? {
 *             suggestions: [
 *               { placePrediction: { placeId: "abc", structuredFormat: { mainText: { text: "Av. San Martín 450" }, secondaryText: { text: "Tostado, Santa Fe" } } } },
 *               { queryPrediction: { text: { text: "san martín" } } },
 *             ],
 *           }
 *         : {
 *             location: { latitude: -29.23, longitude: -61.77 },
 *             formattedAddress: "Av. San Martín 450, Tostado, Santa Fe, Argentina",
 *             addressComponents: [
 *               { longText: "450", types: ["street_number"] },
 *               { longText: "Avenida San Martín", types: ["route"] },
 *             ],
 *           };
 *       return new Response(JSON.stringify(body), { status: 200 });
 *     });
 *     const google = createGooglePlaces("clave-de-prueba");
 *     expect(await google.autocomplete("san martin 450", { session, center: { lat: -29.2, lng: -61.8 } })).toEqual([
 *       { placeId: "abc", main: "Av. San Martín 450", secondary: "Tostado, Santa Fe" },
 *     ]);
 *     const sent = JSON.parse(String(requests[0]!.init.body));
 *     expect(sent).toMatchObject({
 *       input: "san martin 450",
 *       sessionToken: session,
 *       includedRegionCodes: ["ar"],
 *       locationRestriction: { circle: { center: { latitude: -29.2, longitude: -61.8 } } },
 *     });
 *     expect((requests[0]!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("clave-de-prueba");
 *
 *     expect(await google.details("abc", session)).toEqual({ line: "Avenida San Martín 450", hasStreetNumber: true, lat: -29.23, lng: -61.77 });
 *     expect(requests[1]!.url).toContain(`sessionToken=${session}`);
 *   });
 *
 *   it("un error de Google es un PlacesError", async () => {
 *     vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 }));
 *     await expect(createGooglePlaces("mala").autocomplete("san martin", { session, center: null })).rejects.toThrow(PlacesError);
 *   });
 * });
 */
