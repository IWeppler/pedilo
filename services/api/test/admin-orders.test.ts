import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bearer, createTestContext, type TestContext } from "./helpers";

/** Pedidos para soporte (ADR 0102): búsqueda y detalle, solo para el admin. */
let ctx: TestContext;
let admin: string;
let owner: string;
let buyer: string;
let merchantId: string;
let branchId: string;
let zoneId: string;
let productId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT", url: string, token?: string, payload?: Body, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method, url, headers: { ...(token && bearer(token)), ...headers }, ...(payload !== undefined && { payload }) });

let seq = 0;
const placeOrder = async () => {
  const res = await req(
    "POST",
    "/v1/public/orders",
    buyer,
    {
      merchantSlug: "pizzeria-sol",
      branchId,
      fulfillmentType: "DELIVERY",
      deliveryZoneId: zoneId,
      deliveryAddress: { line: "Belgrano 456" },
      items: [{ productId, modifiers: [], quantity: 1 }],
    },
    { "idempotency-key": `admin-orders-${++seq}-${Date.now()}` },
  );
  expect(res.statusCode).toBe(201);
  return res.json().order as { id: string; code: string; customer: { name: string; phone: string } };
};
const search = (query: string, token = admin) => req("GET", `/v1/admin/orders${query}`, token);

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  buyer = await ctx.customerToken();
  owner = (await ctx.tokenFor()).token;
  const cityId = (await req("POST", "/v1/admin/cities", admin, { name: "Tostado", province: "Santa Fe" })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", admin, { kind: "MERCHANT", name: "Gastronomía" })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", owner, { displayName: "Pizzería Sol", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, owner, { name: "Centro", cityId, addressLine: "San Martín 123", acceptsPickup: true, acceptsDelivery: true })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, owner, { ranges: allDay });
  zoneId = (await req("POST", `/v1/merchants/${merchantId}/branches/${branchId}/zones`, owner, { name: "Norte", feeMinor: 100000 })).json().id;
  await req("POST", `/v1/merchants/${merchantId}/submit`, owner);
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, admin);
  productId = (await req("POST", `/v1/merchants/${merchantId}/menu/products`, owner, { name: "Muzzarella", priceMinor: 900000, variants: [], modifierGroups: [] })).json().id;
});
afterAll(() => ctx.close());

describe("pedidos para soporte (ADR 0102)", () => {
  it("solo el admin busca y ve el detalle", async () => {
    const order = await placeOrder();
    expect((await search("", owner)).statusCode).toBe(403);
    expect((await req("GET", `/v1/admin/orders/${order.id}`, owner)).statusCode).toBe(403);
    expect((await req("GET", "/v1/admin/orders")).statusCode).toBe(401);
  });

  it("busca por código (con o sin #), teléfono y nombre", async () => {
    const order = await placeOrder();
    const ids = async (q: string) => ((await search(`?q=${encodeURIComponent(q)}`)).json().orders as Array<{ id: string }>).map((o) => o.id);
    expect(await ids(order.code)).toContain(order.id);
    expect(await ids(`#${order.code.toLowerCase()}`)).toContain(order.id);
    const digits = order.customer.phone.replace(/\D/g, "");
    expect(await ids(`+54 9 ${digits.slice(-10)}`)).toContain(order.id);
    expect(await ids("pizzería")).toContain(order.id);
    expect(await ids(order.customer.name.split(" ")[0]!)).toContain(order.id);
    expect(await ids("ZZZZZZ")).toEqual([]);
  });

  it("en curso o terminados, de a páginas", async () => {
    const done = await placeOrder();
    await req("POST", `/v1/merchants/${merchantId}/orders/${done.id}/transition`, owner, { to: "REJECTED", reason: "Sin muzzarella hoy" });
    const active = (await search("?scope=active")).json().orders as Array<{ id: string }>;
    const finished = (await search("?scope=done")).json().orders as Array<{ id: string }>;
    expect(active.map((o) => o.id)).not.toContain(done.id);
    expect(finished.map((o) => o.id)).toContain(done.id);

    const first = (await search("?limit=1")).json();
    expect(first.orders).toHaveLength(1);
    expect(first.nextBefore).not.toBeNull();
    const second = (await search(`?limit=1&before=${encodeURIComponent(first.nextBefore)}`)).json();
    expect(second.orders[0].id).not.toBe(first.orders[0].id);
  });

  it("el detalle trae teléfono, ciudad, historial, reparto sin PIN y reclamos", async () => {
    const order = await placeOrder();
    await req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, owner, { to: "ACCEPTED" });
    await req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/delivery`, owner);
    const res = await req("GET", `/v1/admin/orders/${order.id}`, admin);
    expect(res.statusCode).toBe(200);
    const detail = res.json();
    expect(detail.customer.phone).toBe(order.customer.phone);
    expect(detail.city).toMatchObject({ name: "Tostado" });
    expect(detail.events.length).toBeGreaterThan(0);
    expect(detail.dispatch).toMatchObject({ status: "OFFERED", pin: null });
    expect(detail.claims).toEqual([]);
    expect((await req("GET", "/v1/admin/orders/00000000-0000-4000-8000-000000000000", admin)).statusCode).toBe(404);
  });
});

describe("buscar en todo el panel (Ctrl+K)", () => {
  const find = (q: string, token = admin) => req("GET", `/v1/admin/search?q=${encodeURIComponent(q)}`, token);

  it("solo el admin", async () => {
    expect((await find("pizza", owner)).statusCode).toBe(403);
  });

  it("encuentra el comercio sin tildes ni mayúsculas, y sus pedidos", async () => {
    const order = await placeOrder();
    const res = (await find("PIZZERIA")).json();
    expect(res.merchants.map((m: { id: string }) => m.id)).toContain(merchantId);
    expect(res.orders.map((o: { id: string }) => o.id)).toContain(order.id);
  });

  it("encuentra al cliente y al repartidor por teléfono", async () => {
    const order = await placeOrder();
    const res = (await find(order.customer.phone)).json();
    expect(res.customers.length).toBeGreaterThan(0);
    const { token } = await ctx.tokenFor();
    const city = (await req("GET", "/v1/admin/cities", admin)).json()[0].id;
    expect((await req("POST", "/v1/courier/profile", token, { displayName: "Ramón Díaz", phone: "3491 778899", vehicle: "MOTO", cityId: city })).statusCode).toBe(201);
    const byPhone = (await find("+54 9 3491 778899")).json();
    expect(byPhone.couriers.map((c: { name: string }) => c.name)).toContain("Ramón Díaz");
    expect((await find("ramon")).json().couriers.map((c: { name: string }) => c.name)).toContain("Ramón Díaz");
  });

  it("con menos de 2 letras no busca", async () => {
    expect((await find("a")).json()).toEqual({ orders: [], merchants: [], couriers: [], customers: [] });
  });
});
