import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deliverySurcharges, orders } from "../src/db/schema";
import { surchargedFee } from "../src/modules/geography/service";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Recargo del envío por lluvia o demanda (ADR 0053). */
let ctx: TestContext;
let admin: string;
let owner: string;
let cityId: string;
let branchId: string;
let paidZone: string; // envío $1.500
let freeZone: string; // envío $0
let productId: string;
let seq = 0;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const setSurcharge = (payload: Body, token = admin) => req("PUT", `/v1/admin/cities/${cityId}/delivery-surcharge`, { token, payload });
const order = (zoneId: string) => ({
  merchantSlug: "rotiseria-lluvia",
  branchId,
  fulfillmentType: "DELIVERY",
  deliveryZoneId: zoneId,
  deliveryAddress: { line: "Belgrano 456" },
  items: [{ productId, modifiers: [], quantity: 1 }],
});
const zoneFees = async () => {
  const menu = (await req("GET", "/v1/public/merchants/rotiseria-lluvia")).json();
  return Object.fromEntries((menu.merchant.branches[0].zones as Array<{ id: string; feeMinor: number }>).map((z) => [z.id, z]));
};

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Rotiserías" } })).json().id;
  const merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Rotisería Lluvia", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 500", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: true },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  paidZone = (await req("POST", `/v1/merchants/${merchantId}/branches/${branchId}/zones`, { token: owner, payload: { name: "Tostado", feeMinor: 150_000 } })).json().id;
  freeZone = (await req("POST", `/v1/merchants/${merchantId}/branches/${branchId}/zones`, { token: owner, payload: { name: "Cerca", feeMinor: 0 } })).json().id;
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
  productId = (
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name: "Pollo", priceMinor: 1_000_000, variants: [], modifierGroups: [] } })
  ).json().id;
});
afterAll(() => ctx.close());

describe("recargo del envío por lluvia o demanda (ADR 0053)", () => {
  it("redondea para arriba a $50 y no toca un envío de $0", () => {
    expect(surchargedFee(150_000, 30)).toBe(195_000);
    expect(surchargedFee(150_000, 25)).toBe(190_000); // $1.875 → $1.900
    expect(surchargedFee(0, 50)).toBe(0);
    expect(surchargedFee(150_000, 0)).toBe(150_000);
  });

  it("solo el admin lo prende; dura como mucho 24 horas y termina en el futuro", async () => {
    expect((await setSurcharge({ percent: 30, reason: "RAIN", endsAt: inHours(2) }, owner)).statusCode).toBe(403);
    expect((await setSurcharge({ percent: 30, reason: "RAIN", endsAt: inHours(-1) })).statusCode).toBe(400);
    expect((await setSurcharge({ percent: 30, reason: "RAIN", endsAt: inHours(25) })).statusCode).toBe(400);
    expect((await setSurcharge({ percent: 0, reason: "RAIN", endsAt: inHours(2) })).statusCode).toBe(400);
    const list = (await req("GET", "/v1/admin/delivery-surcharges", { token: admin })).json();
    expect(list).toEqual([{ city: expect.objectContaining({ id: cityId }), surcharge: null }]);
  });

  it("prendido: el menú, la cotización y el pedido muestran el envío subido; el de $0 sigue gratis", async () => {
    const set = await setSurcharge({ percent: 30, reason: "RAIN", endsAt: inHours(2) });
    expect(set.json()[0].surcharge).toMatchObject({ percent: 30, reason: "RAIN" });

    const zones = await zoneFees();
    expect(zones[paidZone]).toMatchObject({ feeMinor: 195_000 });
    expect(zones[paidZone]).not.toHaveProperty("baseFeeMinor");
    expect(zones[freeZone]).toMatchObject({ feeMinor: 0 });

    const customer = await ctx.customerToken();
    const quote = (await req("POST", "/v1/public/orders/quote", { token: customer, payload: order(paidZone) })).json();
    expect(quote).toMatchObject({ deliveryFeeMinor: 195_000 });

    const res = await req("POST", "/v1/public/orders", {
      token: customer,
      headers: { "idempotency-key": `lluvia-${++seq}-${Date.now()}` },
      payload: order(paidZone),
    });
    expect(res.statusCode).toBe(201);
    const created = res.json().order as { id: string; deliveryFeeMinor: number; totalMinor: number };
    expect(created.deliveryFeeMinor).toBe(195_000);
    // Se guarda cuánto fue recargo, aunque el cliente no lo ve aparte.
    const [row] = await ctx.db.select().from(orders).where(eq(orders.id, created.id));
    expect(row!.deliverySurchargeMinor).toBe(45_000);
  });

  it("apagado: vuelve el envío de siempre", async () => {
    const cleared = await req("DELETE", `/v1/admin/cities/${cityId}/delivery-surcharge`, { token: admin });
    expect(cleared.json()[0].surcharge).toBeNull();
    expect((await zoneFees())[paidZone]).toMatchObject({ feeMinor: 150_000 });

    // También se apaga solo a la hora de fin.
    await setSurcharge({ percent: 50, reason: "DEMAND", endsAt: inHours(1) });
    expect((await zoneFees())[paidZone]).toMatchObject({ feeMinor: 225_000 });
    await ctx.db.update(deliverySurcharges).set({ endsAt: new Date(Date.now() - 1000) }).where(eq(deliverySurcharges.cityId, cityId));
    expect((await zoneFees())[paidZone]).toMatchObject({ feeMinor: 150_000 });
  });
});
