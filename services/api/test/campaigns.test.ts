import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { orders, products } from "../src/db/schema";
import { cityMoment } from "../src/modules/campaigns/service";

import { bearer, createTestContext, type TestContext } from "./helpers";

/** Campañas y momentos del día del inicio (ADR 0104). */

let ctx: TestContext;
let admin: string;
let owner: string;
let cityId: string;
let pizzeria: string;
let cafe: string;
let branchId: string;
let pizzas: string; // tipo de comida
let cafeteria: string;
const ids: Record<string, string> = {};
let seq = 0;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({ method, url, headers: { ...(opts.token && bearer(opts.token)), ...opts.headers }, ...(opts.payload !== undefined && { payload: opts.payload }) });

const merchant = async (name: string, rubro: string) => {
  const id = (
    await req("POST", "/v1/merchants", { token: owner, payload: { displayName: name, legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" } })
  ).json().id as string;
  const branch = (
    await req("POST", `/v1/merchants/${id}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: false },
    })
  ).json().id as string;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${id}/branches/${branch}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${id}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${id}/approve`, { token: admin });
  return { id, branch };
};

const product = async (merchantId: string, name: string, categoryId: string | null) => {
  const res = await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name, priceMinor: 500_000, categoryId, variants: [], modifierGroups: [] } });
  expect(res.statusCode).toBe(201);
  ids[name] = res.json().id;
  return ids[name]!;
};

const campaign = (payload: Body = {}) =>
  req("POST", "/v1/admin/campaigns", {
    token: admin,
    payload: {
      cityId,
      name: "Clásico",
      title: "El clásico se vive en casa",
      startsAt: new Date(Date.now() - 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      ...payload,
    },
  });

// Martes 12:00 en Tostado (UTC-3).
const tuesdayNoon = new Date("2027-03-02T15:00:00Z");

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" } })).json().id;
  pizzas = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "PRODUCT", name: "Pizzas", slug: "pizzas" } })).json().id;
  cafeteria = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "PRODUCT", name: "Cafetería", slug: "cafeteria" } })).json().id;
  const p = await merchant("Pizzería Clásica", rubro);
  pizzeria = p.id;
  branchId = p.branch;
  cafe = (await merchant("Café del Centro", rubro)).id;
  await product(pizzeria, "Muzzarella", pizzas);
  await product(pizzeria, "Napolitana", pizzas);
  await product(pizzeria, "Fugazzeta", pizzas);
  await product(pizzeria, "Coca 1,5 L", null);
  await product(cafe, "Café con leche", cafeteria);
  // Las colecciones solo muestran productos con foto.
  await ctx.db.update(products).set({ imagePath: "merchants/x/foto.webp" }).where(inArray(products.id, Object.values(ids)));
});
afterAll(() => ctx.close());

describe("campañas del inicio (ADR 0104)", () => {
  let campaignId: string;

  it("solo el admin las crea, y valida fechas y horario", async () => {
    expect((await req("POST", "/v1/admin/campaigns", { token: owner, payload: {} })).statusCode).toBe(403);
    expect((await campaign({ endsAt: new Date(Date.now() - 7_200_000).toISOString() })).statusCode).toBe(400);
    expect((await campaign({ dailyFromMinute: 600 })).statusCode).toBe(400);
    expect((await campaign({ foodTypeIds: [pizzeria] })).statusCode).toBe(400);

    const res = await campaign({ foodTypeIds: [pizzas], productIds: [ids["Coca 1,5 L"]!], subtitle: "Pizzas y bebidas", sponsorName: "Cervecería Local" });
    expect(res.statusCode).toBe(201);
    campaignId = res.json().id;
    expect(res.json()).toMatchObject({ phase: "LIVE", stats: { impressions: 0, orders: 0 } });
    const list = (await req("GET", `/v1/admin/campaigns?cityId=${cityId}`, { token: admin })).json() as Array<{ id: string }>;
    expect(list.map((c) => c.id)).toContain(campaignId);
  });

  it("el inicio muestra la campaña: primero lo elegido a mano y después los del tipo de comida", async () => {
    const { moment } = (await req("GET", "/v1/public/cities/tostado/moment")).json();
    expect(moment).toMatchObject({ kind: "CAMPAIGN", campaignId, title: "El clásico se vive en casa", subtitle: "Pizzas y bebidas", sponsorName: "Cervecería Local" });
    const names = (moment.products as Array<{ name: string }>).map((p) => p.name);
    expect(names[0]).toBe("Coca 1,5 L");
    expect(names).toEqual(expect.arrayContaining(["Muzzarella", "Napolitana", "Fugazzeta"]));
    expect(names).not.toContain("Café con leche");
    expect((await req("GET", "/v1/public/cities/nada/moment")).statusCode).toBe(404);
  });

  it("fuera de su horario, en otro día o pausada no se ve; la de más prioridad gana", async () => {
    // A las 12 del martes, una campaña de 17 a 23:59 no se muestra.
    await req("PUT", `/v1/admin/campaigns/${campaignId}`, {
      token: admin,
      payload: { cityId, name: "Clásico", title: "El clásico se vive en casa", startsAt: "2027-03-01T03:00:00Z", endsAt: "2027-03-05T03:00:00Z", dailyFromMinute: 17 * 60, dailyToMinute: 1439, foodTypeIds: [pizzas] },
    });
    expect((await cityMoment(ctx.db, "tostado", tuesdayNoon))?.kind).toBe("DAYPART");
    expect((await cityMoment(ctx.db, "tostado", new Date("2027-03-02T21:00:00Z")))?.campaignId).toBe(campaignId);

    const other = (
      await campaign({ name: "Otra", title: "Una noche para dos", priority: 10, weekdays: [3], startsAt: "2027-03-01T03:00:00Z", endsAt: "2027-03-05T03:00:00Z", merchantIds: [cafe] })
    ).json();
    // Miércoles a la noche: gana la de prioridad 10, con su comercio participante.
    const wednesday = await cityMoment(ctx.db, "tostado", new Date("2027-03-03T21:00:00Z"));
    expect(wednesday).toMatchObject({ campaignId: other.id, merchants: [{ name: "Café del Centro" }] });
    expect(wednesday?.products.map((p) => p.name)).toEqual(["Café con leche"]);

    await req("POST", `/v1/admin/campaigns/${other.id}/pause`, { token: admin, payload: { paused: true } });
    expect((await cityMoment(ctx.db, "tostado", new Date("2027-03-03T21:00:00Z")))?.campaignId).toBe(campaignId);
    expect((await req("DELETE", `/v1/admin/campaigns/${other.id}`, { token: admin })).statusCode).toBe(204);
  });

  it("sin campaña, la colección de la hora con los tipos de comida de ese momento", async () => {
    const lunch = await cityMoment(ctx.db, "tostado", tuesdayNoon);
    expect(lunch).toMatchObject({ kind: "DAYPART", daypart: "LUNCH", title: "¿Qué almorzamos hoy?", campaignId: null });
    expect(lunch?.products.map((p) => p.name).sort()).toEqual(["Fugazzeta", "Muzzarella", "Napolitana"]);
    // A las 3 de la mañana, nada.
    expect(await cityMoment(ctx.db, "tostado", new Date("2027-03-02T06:00:00Z"))).toBeNull();
    // Desayuno con solo un café: muy poco para una fila.
    expect(await cityMoment(ctx.db, "tostado", new Date("2027-03-02T11:00:00Z"))).toBeNull();

    // El admin saca las pizzas del almuerzo: ya no hay colección.
    const dayparts = await req("PUT", "/v1/admin/home-dayparts/LUNCH", { token: admin, payload: { foodTypeIds: [cafeteria] } });
    expect(dayparts.json().find((d: { key: string }) => d.key === "LUNCH")).toMatchObject({ custom: true, foodTypeIds: [cafeteria] });
    expect(await cityMoment(ctx.db, "tostado", tuesdayNoon)).toBeNull();
  });

  it("cuenta vistas, toques, agregados y los pedidos que trajo", async () => {
    for (const kind of ["impression", "impression", "click", "add"]) {
      expect((await req("POST", `/v1/public/campaigns/${campaignId}/events`, { payload: { kind } })).statusCode).toBe(204);
    }
    const customer = await ctx.customerToken({ phone: "3491 700001" });
    const order = await req("POST", "/v1/public/orders", {
      token: customer,
      headers: { "idempotency-key": `campaign-${++seq}` },
      payload: {
        merchantSlug: "pizzeria-clasica",
        branchId,
        fulfillmentType: "PICKUP",
        items: [{ productId: ids["Muzzarella"], modifiers: [], quantity: 2 }],
        source: { kind: "CAMPAIGN", id: campaignId },
      },
    });
    expect(order.statusCode, order.body).toBe(201);
    const [row] = await ctx.db.select().from(orders).where(eq(orders.id, order.json().order.id));
    expect(row).toMatchObject({ sourceKind: "CAMPAIGN", sourceId: campaignId });
    await ctx.db.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, row!.id));

    const stats = (await req("GET", `/v1/admin/campaigns/${campaignId}`, { token: admin })).json().stats;
    expect(stats).toEqual({ impressions: 2, clicks: 1, adds: 1, orders: 1, newCustomers: 1, salesMinor: 1_000_000, discountMinor: 0 });
  });

  it("busca productos de la ciudad para elegir a mano", async () => {
    const found = (await req("GET", `/v1/admin/campaign-products?cityId=${cityId}&q=muzza`, { token: admin })).json();
    expect(found).toEqual([expect.objectContaining({ name: "Muzzarella", merchant: { id: pizzeria, name: "Pizzería Clásica" } })]);
    const picked = (await req("GET", `/v1/admin/campaign-products?cityId=${cityId}&ids=${ids["Coca 1,5 L"]}`, { token: admin })).json();
    expect(picked.map((p: { name: string }) => p.name)).toEqual(["Coca 1,5 L"]);
  });
});
