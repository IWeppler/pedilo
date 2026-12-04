import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { orders } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Hora estimada de llegada del pedido (ADR 0057). */
let ctx: TestContext;
let admin: string;
let owner: string;
let merchantId: string;
let branchId: string;
let productId: string;
let citySlug: string;
let seq = 0;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });
const setAvailability = (payload: Body, token = owner) => req("PUT", `/v1/merchants/${merchantId}/availability`, { token, payload });
const publicMerchant = async () => (await req("GET", "/v1/public/merchants/rotiseria-eta")).json().merchant;
const listed = async () =>
  ((await req("GET", `/v1/public/cities/${citySlug}/merchants`)).json() as Array<{ slug: string }>).find((m) => m.slug === "rotiseria-eta");
const placeOrder = async (extra: Body = {}) =>
  req("POST", "/v1/public/orders", {
    token: await ctx.customerToken(),
    headers: { "idempotency-key": `eta-${++seq}-${Date.now()}` },
    payload: { merchantSlug: "rotiseria-eta", branchId, fulfillmentType: "PICKUP", items: [{ productId, modifiers: [], quantity: 1 }], ...extra },
  });

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  const city = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json();
  citySlug = city.slug;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Rotiserías" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Rotisería ETA", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId: city.id, addressLine: "San Martín 500", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: false, lat: -29.24, lng: -61.77 },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
  await req("PATCH", `/v1/merchants/${merchantId}`, { token: owner, payload: { prepMinutes: 20 } });
  productId = (
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name: "Pollo", priceMinor: 1_000_000, variants: [], modifierGroups: [] } })
  ).json().id;
});
afterAll(() => ctx.close());

const minutesFromNow = (iso: string) => Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
const track = async (id: string, token: string) =>
  (await req("GET", `/v1/public/orders/${id}`, { headers: { "x-order-token": token } })).json();
const move = (id: string, to: string) => req("POST", `/v1/merchants/${merchantId}/orders/${id}/transition`, { token: owner, payload: { to } });

describe("hora estimada de llegada (ADR 0057)", () => {
  it("se promete al pedir, se recalcula en cada etapa y se va al terminar", async () => {
    const res = await placeOrder();
    expect(res.statusCode).toBe(201);
    const { order, trackingToken } = res.json() as { order: { id: string }; trackingToken: string };

    // Retiro con 20 min de preparación: franja de 20 a 30 min.
    let o = await track(order.id, trackingToken);
    expect(minutesFromNow(o.eta.from)).toBeGreaterThanOrEqual(20);
    expect(minutesFromNow(o.eta.to)).toBeLessThanOrEqual(31);
    expect(o.eta.late).toBe(false);
    expect(o.branchLocation).toEqual({ lat: -29.24, lng: -61.77 });

    expect((await move(order.id, "ACCEPTED")).statusCode).toBe(200);
    // Aceptar lo pone en preparación en el mismo paso.
    expect((await move(order.id, "READY")).statusCode).toBe(200);
    o = await track(order.id, trackingToken);
    expect(minutesFromNow(o.eta.to)).toBeLessThanOrEqual(1);

    expect((await move(order.id, "PICKED_UP")).statusCode).toBe(200);
    expect((await track(order.id, trackingToken)).eta).toBeNull();
  });

  it("con demora si la franja se corrió de lo prometido", async () => {
    const { order, trackingToken } = (await placeOrder()).json() as { order: { id: string }; trackingToken: string };
    const soon = new Date(Date.now() + 5 * 60_000);
    await ctx.db.update(orders).set({ etaPromisedTo: soon }).where(eq(orders.id, order.id));
    expect((await track(order.id, trackingToken)).eta.late).toBe(true);
  });
});
