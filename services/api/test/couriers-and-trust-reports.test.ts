import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { orders, payments } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Métricas de repartidores y señales de confianza del admin (ADR 0076). */

let ctx: TestContext;
let buyer: string;
let otherBuyer: string; // otra cuenta con el mismo teléfono que `buyer`
let admin: string;
let owner: string;
let c1: string;
let c2: string;
let merchantId: string;
let branchId: string;
let zoneId: string;
let cityId: string;
let productId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

let seq = 0;
const placeOrder = async (fulfillment: "DELIVERY" | "PICKUP", token = buyer) => {
  const res = await req("POST", "/v1/public/orders", {
    token,
    headers: { "idempotency-key": `trust-${++seq}-${Date.now()}` },
    payload: {
      merchantSlug: "pizzeria-metricas",
      branchId,
      fulfillmentType: fulfillment,
      ...(fulfillment === "DELIVERY" && { deliveryZoneId: zoneId, deliveryAddress: { line: "Belgrano 456", notes: "Timbre B" } }),
      items: [{ productId, modifiers: [], quantity: 1 }],
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json().order.id as string;
};
const transition = async (orderId: string, to: string, reason?: string) => {
  const res = await req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to, ...(reason && { reason }) } });
  expect(res.statusCode).toBe(200);
};
const courierStatus = (token: string, deliveryId: string, to: string, reason?: string) =>
  req("POST", `/v1/courier/deliveries/${deliveryId}/status`, {
    token,
    payload: { to, eventId: `ev-${++seq}-${Date.now()}`, ...(reason && { reason }) },
  });
/** Pedido con envío, listo y con la oferta publicada (sin PIN). */
const offered = async () => {
  const orderId = await placeOrder("DELIVERY");
  await transition(orderId, "ACCEPTED");
  const res = await req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/delivery`, { token: owner, payload: { requirePin: false } });
  expect(res.statusCode).toBe(201);
  await transition(orderId, "READY");
  return { orderId, deliveryId: res.json().dispatch.id as string };
};
const report = async (path: string, query = "") => {
  const res = await req("GET", `/v1/admin/reports/${path}${query}`, { token: admin });
  expect(res.statusCode).toBe(200);
  return res.json();
};

beforeAll(async () => {
  ctx = await createTestContext();
  buyer = await ctx.customerToken({ displayName: "Ana", phone: "3491 555-123" });
  otherBuyer = await ctx.customerToken({ displayName: "Ana B", phone: "(3491) 555 123" });
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  [c1, c2] = await Promise.all([ctx.tokenFor(), ctx.tokenFor()]).then((u) => u.map((x) => x.token));

  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Pizzería Métricas", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: true },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  zoneId = (
    await req("POST", `/v1/merchants/${merchantId}/branches/${branchId}/zones`, { token: owner, payload: { name: "Barrio Norte", feeMinor: 150000 } })
  ).json().id;
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
  productId = (
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, {
      token: owner,
      payload: { name: "Muzzarella", priceMinor: 900000, variants: [], modifierGroups: [] },
    })
  ).json().id;

  for (const [token, name] of [
    [c1, "Juan"],
    [c2, "Pedro"],
  ] as const) {
    const id = (
      await req("POST", "/v1/courier/profile", { token, payload: { displayName: name, phone: "3491 555-000", vehicle: "MOTO", cityId } })
    ).json().id;
    await req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload: { status: "APPROVED" } });
    await req("PATCH", "/v1/courier/me", { token, payload: { available: true } });
  }
});
afterAll(() => ctx.close());

describe("métricas de repartidores", () => {
  it("cuenta aceptados, entregados, soltados y rechazados, con tiempos y calificación", async () => {
    // c1 lleva uno de punta a punta; el comercio lo califica.
    const a = await offered();
    expect((await req("POST", `/v1/courier/offers/${a.deliveryId}/accept`, { token: c1 })).statusCode).toBe(200);
    expect((await courierStatus(c1, a.deliveryId, "PICKED_UP")).statusCode).toBe(200);
    expect((await courierStatus(c1, a.deliveryId, "DELIVERED")).statusCode).toBe(200);
    const rated = await req("POST", `/v1/merchants/${merchantId}/deliveries/${a.deliveryId}/courier-rating`, { token: owner, payload: { stars: 4 } });
    expect(rated.statusCode).toBe(201);

    // c2 rechaza una oferta, acepta otra y la suelta.
    const b = await offered();
    expect((await req("POST", `/v1/courier/offers/${b.deliveryId}/decline`, { token: c2 })).statusCode).toBe(204);
    const c = await offered();
    expect((await req("POST", `/v1/courier/offers/${c.deliveryId}/accept`, { token: c2 })).statusCode).toBe(200);
    expect((await courierStatus(c2, c.deliveryId, "COURIER_CANCELLED", "Se me pinchó la rueda")).statusCode).toBe(200);

    const r = await report("couriers");
    expect(r.totals).toMatchObject({ accepted: 2, delivered: 1, cancelled: 1, declined: 1, activeCouriers: 2 });
    expect(r.times.trip.count).toBe(1);
    expect(r.times.toPickup.count).toBe(1);
    expect(r.times.offerToAccept.count).toBe(2);
    expect(r.rating).toEqual({ count: 1, average: 4 });

    const juan = r.byCourier.find((x: { name: string }) => x.name === "Juan");
    const pedro = r.byCourier.find((x: { name: string }) => x.name === "Pedro");
    expect(juan).toMatchObject({ accepted: 1, delivered: 1, cancelled: 0, cancelRate: 0, rating: { count: 1, average: 4 } });
    expect(juan.medianTripMinutes).not.toBeNull();
    expect(pedro).toMatchObject({ accepted: 1, delivered: 0, cancelled: 1, declined: 1, cancelRate: 1, medianTripMinutes: null });
  });

  it("operación: separa la espera del repartidor del viaje y suma el total por comercio", async () => {
    const r = await report("operations");
    expect(r.times.waitForCourier.count).toBe(1);
    expect(r.times.trip.count).toBe(1);
    const m = r.byMerchant.find((x: { merchantId: string }) => x.merchantId === merchantId);
    expect(m.medianTotalMinutes).not.toBeNull();
    expect(m.medianWaitForCourierMinutes).not.toBeNull();
  });

  it("solo para admins y filtra por ciudad", async () => {
    expect((await req("GET", "/v1/admin/reports/couriers", { token: owner })).statusCode).toBe(403);
    const other = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Ceres", province: "Santa Fe" } })).json().id;
    const r = await report("couriers", `?cityId=${other}`);
    expect(r.totals.accepted).toBe(0);
    expect(r.byCourier).toEqual([]);
  });
});

describe("señales de confianza", () => {
  it("chat: cuenta los mensajes con datos tapados y quién los escribió", async () => {
    const orderId = await placeOrder("PICKUP");
    const say = (body: string) => req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/chat`, { token: owner, payload: { body } });
    expect((await say("Llamame al 3491 444555")).statusCode).toBe(200);
    expect((await say("Ya sale")).statusCode).toBe(200);

    const r = await report("trust");
    expect(r.chat).toMatchObject({ messages: 2, hidden: 1 });
    expect(r.chat.senders).toEqual([
      expect.objectContaining({ kind: "MERCHANT", id: merchantId, name: "Pizzería Métricas", hidden: 1, messages: 2, orders: 1 }),
    ]);
  });

  it("promos: el mismo teléfono desde dos cuentas aparece una vez", async () => {
    const promo = await req("POST", `/v1/merchants/${merchantId}/promotions`, {
      token: owner,
      payload: { kind: "OFFER", title: "10% en pizzas", discountType: "PERCENT", value: 10, productIds: [productId] },
    });
    expect(promo.statusCode).toBe(201);
    await placeOrder("PICKUP", buyer);
    await placeOrder("PICKUP", otherBuyer);

    const r = await report("trust");
    const phone = r.sharedPromotions.filter((s: { signal: string }) => s.signal === "PHONE");
    expect(phone).toHaveLength(1);
    expect(phone[0]).toMatchObject({ accounts: 2, orders: 2, promotions: ["10% en pizzas"] });
    expect(phone[0].discountMinor).toBeGreaterThan(0);
  });

  it("clientes frecuentes que dejaron de pedirle a un comercio", async () => {
    const regular = await ctx.customerToken({ displayName: "Bruno", phone: "3491 777-888" });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await placeOrder("PICKUP", regular);
      for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) await transition(id, to);
      ids.push(id);
    }
    // Esos pedidos fueron hace 10 días: el período de hoy ya no tiene ninguno.
    await ctx.db.update(orders).set({ createdAt: sql`now() - interval '10 days'` }).where(inArray(orders.id, ids));

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
    const r = await report("trust", `?from=${today}&to=${today}`);
    const bruno = r.quietRegulars.find((q: { customer: { name: string } }) => q.customer.name === "Bruno");
    expect(bruno).toMatchObject({ merchant: { id: merchantId }, previousOrders: 3, orderedElsewhere: false, hiddenMessages: 0 });

    // Si vuelve a pedir, deja de aparecer.
    await placeOrder("PICKUP", regular);
    const again = await report("trust", `?from=${today}&to=${today}`);
    expect(again.quietRegulars.find((q: { customer: { name: string } }) => q.customer.name === "Bruno")).toBeUndefined();
  });

  it("pagos: contracargos y clientes con varios rechazos", async () => {
    const orderId = await placeOrder("PICKUP");
    const row = (status: "REJECTED" | "CHARGEBACK", i: number) => ({
      orderId,
      merchantId,
      status,
      amountMinor: 900000,
      applicationFeeMinor: 0,
      idempotencyKey: `test-${status}-${i}`,
    });
    await ctx.db.insert(payments).values([row("REJECTED", 1), row("REJECTED", 2), row("REJECTED", 3), row("CHARGEBACK", 4)]);

    const r = await report("trust");
    expect(r.payments.chargebacks).toEqual([expect.objectContaining({ orderId, merchant: "Pizzería Métricas", amountMinor: 900000 })]);
    expect(r.payments.repeatedRejections).toEqual([expect.objectContaining({ attempts: 3, orders: 1, customer: expect.objectContaining({ name: "Ana" }) })]);
  });

  it("solo para admins", async () => {
    expect((await req("GET", "/v1/admin/reports/trust", { token: owner })).statusCode).toBe(403);
  });
});

describe("teléfono del cliente para el comercio (ADR 0077)", () => {
  const asMerchant = async (orderId: string) => {
    for (const scope of ["active", "done"]) {
      const res = await req("GET", `/v1/merchants/${merchantId}/orders?scope=${scope}`, { token: owner });
      expect(res.statusCode, res.body).toBe(200);
      const found = (res.json() as Array<{ id: string; customer: { phone: string | null } }>).find((o) => o.id === orderId);
      if (found) return found.customer.phone;
    }
    throw new Error("El pedido no está en la lista del comercio");
  };

  it("solo con un envío en curso que lleva su cadete: no en retiros, ni con repartidor de Pedilo, ni al terminar", async () => {
    const pickup = await placeOrder("PICKUP");
    expect(await asMerchant(pickup)).toBeNull();

    const own = await placeOrder("DELIVERY");
    expect(await asMerchant(own)).toBe("3491 555-123");
    const accepted = await req("POST", `/v1/merchants/${merchantId}/orders/${own}/transition`, { token: owner, payload: { to: "ACCEPTED" } });
    expect(accepted.json().customer.phone).toBe("3491 555-123");

    const dispatched = await req("POST", `/v1/merchants/${merchantId}/orders/${own}/delivery`, { token: owner, payload: { requirePin: false } });
    expect(dispatched.statusCode).toBe(201);
    expect(dispatched.json().customer.phone).toBeNull();

    const rejected = await placeOrder("DELIVERY");
    await transition(rejected, "REJECTED", "Sin stock");
    expect(await asMerchant(rejected)).toBeNull();
  });
});
