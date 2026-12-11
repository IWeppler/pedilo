import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { branches } from "../src/db/schema";
import { createGooglePlaces, PlacesError, type PlacesProvider } from "../src/modules/places/client";
import { bearer, createTestContext, type TestContext } from "./helpers";

const calls = { autocomplete: [] as Array<{ input: string; center: unknown }>, details: 0 };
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
  async details(placeId) {
    calls.details++;
    if (placeId === "p-calle") return { line: "San Martín", hasStreetNumber: false, lat: -29.23, lng: -61.76 };
    return placeId === "p-1" ? { line: "San Martín 123", hasStreetNumber: true, lat: -29.232, lng: -61.769 } : null;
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
  it("pide sesión iniciada y una sesión de búsqueda válida", async () => {
    expect((await get(`/v1/places/autocomplete?q=san&session=${session}`, false)).statusCode).toBe(401);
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

  it("el detalle trae calle, número y ubicación; sin altura lo avisa", async () => {
    expect((await get(`/v1/places/details?placeId=p-1&session=${session}`)).json()).toEqual({
      line: "San Martín 123",
      hasStreetNumber: true,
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

describe("cliente de Google Places", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("pide sugerencias en Argentina, cerca de la ciudad, y lee calle y número del detalle", async () => {
    const requests: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      const body = url.includes(":autocomplete")
        ? {
            suggestions: [
              { placePrediction: { placeId: "abc", structuredFormat: { mainText: { text: "Av. San Martín 450" }, secondaryText: { text: "Tostado, Santa Fe" } } } },
              { queryPrediction: { text: { text: "san martín" } } },
            ],
          }
        : {
            location: { latitude: -29.23, longitude: -61.77 },
            formattedAddress: "Av. San Martín 450, Tostado, Santa Fe, Argentina",
            addressComponents: [
              { longText: "450", types: ["street_number"] },
              { longText: "Avenida San Martín", types: ["route"] },
            ],
          };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const google = createGooglePlaces("clave-de-prueba");
    expect(await google.autocomplete("san martin 450", { session, center: { lat: -29.2, lng: -61.8 } })).toEqual([
      { placeId: "abc", main: "Av. San Martín 450", secondary: "Tostado, Santa Fe" },
    ]);
    const sent = JSON.parse(String(requests[0]!.init.body));
    expect(sent).toMatchObject({
      input: "san martin 450",
      sessionToken: session,
      includedRegionCodes: ["ar"],
      locationRestriction: { circle: { center: { latitude: -29.2, longitude: -61.8 } } },
    });
    expect((requests[0]!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("clave-de-prueba");

    expect(await google.details("abc", session)).toEqual({ line: "Avenida San Martín 450", hasStreetNumber: true, lat: -29.23, lng: -61.77 });
    expect(requests[1]!.url).toContain(`sessionToken=${session}`);
  });

  it("un error de Google es un PlacesError", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 }));
    await expect(createGooglePlaces("mala").autocomplete("san martin", { session, center: null })).rejects.toThrow(PlacesError);
  });
});
