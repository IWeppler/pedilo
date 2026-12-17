import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { adminPushSubscriptions, branches, customerAddresses, customerProfiles, deliveryZones, merchantRatings, mpWebhookEvents, notificationOutbox, orderEvents, orders, payments, products, pushSubscriptions, users } from "../src/db/schema";
import { MAX_ATTEMPTS, processOutbox, type PushResult, type PushSender } from "../src/modules/notifications/service";
import {
  createOrder,
  DEFAULT_ACCEPT_TIMEOUT_MS,
  EXPIRED_REASON,
  expireOverdueOrders,
  listBranchSlots,
} from "../src/modules/orders/service";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
/** Cliente registrado: solo así se puede pedir (ADR 0026). */
let buyer: string;
let admin: string;
let owner: string;
let stranger: string;
let merchantId: string;
let branchId: string;
let zoneId: string;
let pizza: {
  id: string;
  variants: Array<{ id: string; name: string }>;
  modifierGroups: Array<{ id: string; name: string; modifiers: Array<{ id: string; name: string }> }>;
};
let cokeId: string;
let pausedId: string;

type Body = Record<string, unknown>;
const req = (
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {},
) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

let keySeq = 0;
const newKey = () => `test-key-${++keySeq}-${Date.now()}`;

const placeOrder = (body: Body, key = newKey()) =>
  req("POST", "/v1/public/orders", {
    token: buyer, payload: body, headers: { "idempotency-key": key } });

/** Lo que recibe `createOrder` (el servicio): la ruta le suma nombre y teléfono del perfil. */
const serviceInput = (over: Body = {}) =>
  ({ ...pickupBody(over), customer: { name: "Ana Gómez", phone: "3491 555-123" } }) as unknown as Parameters<typeof createOrder>[1];

const pickupBody = (over: Body = {}): Body => ({
  merchantSlug: "pizzeria-don-pepe",
  branchId,
  fulfillmentType: "PICKUP",
  items: [
    {
      productId: pizza.id,
      variantId: pizza.variants[1]!.id, // Grande $9.000
      modifiers: [
        { modifierId: pizza.modifierGroups[0]!.modifiers[1]!.id, quantity: 1 }, // Integral +$500
        { modifierId: pizza.modifierGroups[1]!.modifiers[0]!.id, quantity: 2 }, // Extra queso 2 × $800
      ],
      quantity: 2,
      notes: "Bien cocida",
    },
    { productId: cokeId, modifiers: [], quantity: 1 },
  ],
  ...over,
});

const ALL_DAY = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));

beforeAll(async () => {
  ctx = await createTestContext();
  buyer = await ctx.customerToken({ displayName: "Ana Gómez" });
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  stranger = (await ctx.tokenFor()).token;

  const cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Pizzería Don Pepe", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", acceptsPickup: true, acceptsDelivery: true },
    })
  ).json().id;
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: ALL_DAY } });
  zoneId = (
    await req("POST", `/v1/merchants/${merchantId}/branches/${branchId}/zones`, {
      token: owner,
      payload: { name: "Centro", feeMinor: 150000, minOrderMinor: 1000000 },
    })
  ).json().id;
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });

  const menu = `/v1/merchants/${merchantId}/menu/products`;
  pizza = (
    await req("POST", menu, {
      token: owner,
      payload: {
        name: "Muzzarella",
        priceMinor: 900000,
        variants: [
          { name: "Chica", priceMinor: 600000 },
          { name: "Grande", priceMinor: 900000 },
        ],
        modifierGroups: [
          { name: "Masa", minSelect: 1, maxSelect: 1, modifiers: [{ name: "Común", priceDeltaMinor: 0 }, { name: "Integral", priceDeltaMinor: 50000 }] },
          { name: "Extras", minSelect: 0, maxSelect: 3, modifiers: [{ name: "Extra queso", priceDeltaMinor: 80000, maxQuantity: 2 }] },
        ],
      },
    })
  ).json();
  cokeId = (await req("POST", menu, { token: owner, payload: { name: "Coca-Cola 1,5 L", priceMinor: 350000, variants: [], modifierGroups: [] } })).json().id;
  pausedId = (
    await req("POST", menu, { token: owner, payload: { name: "Fainá", priceMinor: 100000, available: false, variants: [], modifierGroups: [] } })
  ).json().id;
});
afterAll(() => ctx.close());

describe("crear pedido (invitado)", () => {
  it("recalcula precios en el servidor y guarda snapshots", async () => {
    const res = await placeOrder(pickupBody());
    expect(res.statusCode).toBe(201);
    const { order, trackingToken, replayed } = res.json();
    expect(replayed).toBe(false);
    expect(trackingToken).toEqual(expect.any(String));
    expect(order).toMatchObject({
      status: "PLACED",
      code: expect.stringMatching(/^P-[A-Z2-9]{4}$/),
      fulfillmentType: "PICKUP",
      paymentMethod: "CASH",
      paymentStatus: "PENDING",
      merchant: { name: "Pizzería Don Pepe" },
      branch: { name: "Centro", address: "San Martín 123" },
      delivery: null,
      // (9.000 + 500 + 1.600) × 2 + 3.500 = 25.700
      subtotalMinor: 2570000,
      deliveryFeeMinor: 0,
      totalMinor: 2570000,
    });
    expect(order.items[0]).toMatchObject({
      productName: "Muzzarella",
      variantName: "Grande",
      unitPriceMinor: 1110000,
      quantity: 2,
      totalMinor: 2220000,
      notes: "Bien cocida",
      options: [
        { groupName: "Masa", name: "Integral", quantity: 1, priceDeltaMinor: 50000 },
        { groupName: "Extras", name: "Extra queso", quantity: 2, priceDeltaMinor: 80000 },
      ],
    });
    expect(order.events).toEqual([expect.objectContaining({ fromStatus: null, toStatus: "PLACED", actorType: "CUSTOMER" })]);
  });

  it("la misma Idempotency-Key devuelve el mismo pedido y el mismo token", async () => {
    const key = newKey();
    const first = (await placeOrder(pickupBody(), key)).json();
    const again = (await placeOrder(pickupBody(), key)).json();
    expect(again.replayed).toBe(true);
    expect(again.order.id).toBe(first.order.id);
    expect(again.trackingToken).toBe(first.trackingToken);
  });

  it("sin Idempotency-Key → 400", async () => {
    const res = await req("POST", "/v1/public/orders", {
    token: buyer, payload: pickupBody() });
    expect(res.statusCode).toBe(400);
  });

  it("selección inválida, producto pausado o inexistente → 409 con el ítem", async () => {
    const noMasa = await placeOrder(
      pickupBody({ items: [{ productId: pizza.id, variantId: pizza.variants[0]!.id, modifiers: [], quantity: 1 }] }),
    );
    expect(noMasa.statusCode).toBe(409);
    expect(noMasa.json().error.details).toMatchObject({
      reason: "ITEM_INVALID",
      itemIndex: 0,
      errors: [{ error: "GROUP_MIN_NOT_MET", ref: pizza.modifierGroups[0]!.id }],
    });

    const paused = await placeOrder(pickupBody({ items: [{ productId: pausedId, modifiers: [], quantity: 1 }] }));
    expect(paused.json().error.details).toMatchObject({ reason: "ITEM_INVALID", errors: [{ error: "PRODUCT_UNAVAILABLE" }] });

    const unknown = await placeOrder(pickupBody({ items: [{ productId: crypto.randomUUID(), modifiers: [], quantity: 1 }] }));
    expect(unknown.json().error.details).toMatchObject({ reason: "PRODUCT_UNAVAILABLE", itemIndex: 0 });
  });

  it("envío: exige zona y dirección, respeta el mínimo y suma el costo", async () => {
    const delivery = (over: Body = {}) =>
      pickupBody({ fulfillmentType: "DELIVERY", deliveryZoneId: zoneId, deliveryAddress: { line: "Belgrano 456", notes: "Timbre B" }, ...over });

    expect((await placeOrder(delivery({ deliveryZoneId: undefined }))).statusCode).toBe(400);

    const small = await placeOrder(delivery({ items: [{ productId: cokeId, modifiers: [], quantity: 1 }] }));
    expect(small.statusCode).toBe(409);
    expect(small.json().error.details).toMatchObject({ reason: "MIN_ORDER_NOT_MET", minOrderMinor: 1000000, subtotalMinor: 350000 });

    const ok = await placeOrder(delivery());
    expect(ok.statusCode).toBe(201);
    expect(ok.json().order).toMatchObject({
      deliveryFeeMinor: 150000,
      totalMinor: 2720000,
      delivery: { zoneName: "Centro", addressLine: "Belgrano 456", addressNotes: "Timbre B" },
    });
  });

  it("guarda quién recibe sin cambiar el comprador ni el perfil, también al reintentar", async () => {
    const key = newKey();
    const payload = pickupBody({ fulfillmentType: "DELIVERY", deliveryZoneId: zoneId,
      deliveryAddress: { line: "Belgrano 456" }, recipient: { name: "  Lucía Ruiz  ", phone: "  3491 444-222  " } });
    const placed = await placeOrder(payload, key);
    expect(placed.statusCode).toBe(201);
    const { order, trackingToken } = placed.json();
    expect(order).toMatchObject({ customer: { name: "Ana Gómez", phone: "3491 555-123" },
      recipient: { name: "Lucía Ruiz", phone: "3491 444-222" } });
    const tracked = await req("GET", `/v1/public/orders/${order.id}`, { headers: { "x-order-token": trackingToken } });
    expect(tracked.json().recipient).toEqual(order.recipient);
    const replay = await placeOrder({ ...payload, recipient: { name: "Otro nombre", phone: "3491 888-999" } }, key);
    expect(replay.json()).toMatchObject({ replayed: true, order: { id: order.id, recipient: order.recipient } });
    const own = await placeOrder(pickupBody());
    expect(own.json().order).toMatchObject({ customer: order.customer, recipient: null });
  });

  it("rechaza destinatarios incompletos, teléfonos inválidos y destinatarios en retiros", async () => {
    for (const recipient of [{ name: "Lucía" }, { name: " ", phone: "3491 444222" }, { name: "Lucía", phone: "--------" },
      { name: "Lucía", phone: "123" }, { name: "Lucía", phone: "no es teléfono" }]) {
      const response = await placeOrder(pickupBody({ fulfillmentType: "DELIVERY", deliveryZoneId: zoneId,
        deliveryAddress: { line: "Belgrano 456" }, recipient }));
      expect(response.statusCode).toBe(400);
    }
    expect((await placeOrder(pickupBody({ recipient: { name: "Lucía", phone: "3491 444222" } }))).statusCode).toBe(400);
  });

  it("sucursal cerrada → 409 BRANCH_CLOSED (con hora fija)", async () => {
    const merchantRanges = [{ weekday: 1, opensAt: "09:00", closesAt: "13:00" }];
    await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: merchantRanges } });
    try {
      // Martes 2026-12-01 10:00 en Argentina (13:00 UTC): la sucursal abre solo los lunes.
      await expect(
        createOrder(ctx.db, serviceInput(), newKey(), { secret: "x".repeat(16), now: new Date("2026-12-01T13:00:00Z") }),
      ).rejects.toMatchObject({ statusCode: 409, details: { reason: "BRANCH_CLOSED" } });
    } finally {
      await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: ALL_DAY } });
    }
  });

  it("comercio inexistente o no aprobado → 404", async () => {
    expect((await placeOrder(pickupBody({ merchantSlug: "no-existe" }))).statusCode).toBe(404);
  });
});

describe("seguimiento y cancelación del cliente", () => {
  it("con el token se ve el pedido; con otro token o sin él, no", async () => {
    const { order, trackingToken } = (await placeOrder(pickupBody())).json();
    const ok = await req("GET", `/v1/public/orders/${order.id}`, { headers: { "x-order-token": trackingToken } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().id).toBe(order.id);

    const wrong = await req("GET", `/v1/public/orders/${order.id}`, { headers: { "x-order-token": "x".repeat(43) } });
    expect(wrong.statusCode).toBe(404);
    expect((await req("GET", `/v1/public/orders/${order.id}`)).statusCode).toBe(400);
  });

  it("puede cancelar antes de la aceptación, no después", async () => {
    const a = (await placeOrder(pickupBody())).json();
    const cancelled = await req("POST", `/v1/public/orders/${a.order.id}/cancel`, { headers: { "x-order-token": a.trackingToken }, payload: {} });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ status: "CANCELLED", statusReason: "Cancelado por el cliente" });
    // Trae lo mismo que el seguimiento: la app reemplaza el pedido en pantalla con esta respuesta.
    const tracked = await req("GET", `/v1/public/orders/${a.order.id}`, { headers: { "x-order-token": a.trackingToken } });
    expect(cancelled.json()).toEqual(tracked.json());
    expect(cancelled.json().chat).toBeDefined();

    const b = (await placeOrder(pickupBody())).json();
    await req("POST", `/v1/merchants/${merchantId}/orders/${b.order.id}/transition`, { token: owner, payload: { to: "ACCEPTED" } });
    const late = await req("POST", `/v1/public/orders/${b.order.id}/cancel`, { headers: { "x-order-token": b.trackingToken }, payload: {} });
    expect(late.statusCode).toBe(409);
    expect(late.json().error.details.reason).toBe("NOT_CANCELLABLE");
  });
});

describe("gestión del comercio", () => {
  it("flujo de retiro: aceptar (pasa solo a «en preparación») → listo (pasa solo a «listo para retirar») → retirado", async () => {
    const { order, trackingToken } = (await placeOrder(pickupBody())).json();
    const go = (to: string, reason?: string) =>
      req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, { token: owner, payload: { to, ...(reason && { reason }) } });

    expect((await go("PREPARING")).statusCode).toBe(409); // todavía no fue aceptado
    // Lo antes posible: aceptar es mandarlo a la cocina.
    const accepted = (await go("ACCEPTED")).json();
    expect(accepted.status).toBe("PREPARING");
    expect(accepted.events.slice(-2).map((e: { toStatus: string; actorType: string }) => [e.toStatus, e.actorType])).toEqual([
      ["ACCEPTED", "MERCHANT"],
      ["PREPARING", "SYSTEM"],
    ]);
    const ready = (await go("READY")).json();
    expect(ready.status).toBe("READY_FOR_PICKUP");
    expect(ready.events.slice(-2).map((e: { toStatus: string; actorType: string }) => [e.toStatus, e.actorType])).toEqual([
      ["READY", "MERCHANT"],
      ["READY_FOR_PICKUP", "SYSTEM"],
    ]);

    const active = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=active`, { token: owner })).json();
    expect(active.map((o: { id: string }) => o.id)).toContain(order.id);

    expect((await go("PICKED_UP")).json().status).toBe("PICKED_UP");
    const done = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=done`, { token: owner })).json();
    expect(done.map((o: { id: string }) => o.id)).toContain(order.id);

    // El cliente ve el historial completo.
    const tracked = (await req("GET", `/v1/public/orders/${order.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(tracked.events.map((e: { toStatus: string }) => e.toStatus)).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "READY",
      "READY_FOR_PICKUP",
      "PICKED_UP",
    ]);
  });

  it("rechazar exige motivo, y el cliente lo ve", async () => {
    const { order, trackingToken } = (await placeOrder(pickupBody())).json();
    const url = `/v1/merchants/${merchantId}/orders/${order.id}/transition`;
    expect((await req("POST", url, { token: owner, payload: { to: "REJECTED" } })).statusCode).toBe(400);
    const rejected = await req("POST", url, { token: owner, payload: { to: "REJECTED", reason: "Nos quedamos sin muzzarella" } });
    expect(rejected.json()).toMatchObject({ status: "REJECTED", statusReason: "Nos quedamos sin muzzarella" });
    const tracked = (await req("GET", `/v1/public/orders/${order.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(tracked.statusReason).toBe("Nos quedamos sin muzzarella");
  });

  it("envío: listo → salió → entregado", async () => {
    const { order } = (
      await placeOrder(pickupBody({ fulfillmentType: "DELIVERY", deliveryZoneId: zoneId, deliveryAddress: { line: "Belgrano 456" } }))
    ).json();
    const go = (to: string) => req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, { token: owner, payload: { to } });
    expect((await go("ACCEPTED")).json().status).toBe("PREPARING"); // aceptar lo manda a la cocina
    for (const to of ["READY", "PICKED_UP_BY_COURIER", "DELIVERED"]) {
      expect((await go(to)).json().status).toBe(to);
    }
    expect((await go("READY_FOR_PICKUP")).statusCode).toBe(409);
  });

  it("un usuario ajeno no ve ni toca pedidos del comercio", async () => {
    const { order } = (await placeOrder(pickupBody())).json();
    expect((await req("GET", `/v1/merchants/${merchantId}/orders`, { token: stranger })).statusCode).toBe(404);
    expect(
      (await req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, { token: stranger, payload: { to: "ACCEPTED" } })).statusCode,
    ).toBe(404);
  });

  it("editar el menú no cambia pedidos existentes (snapshot)", async () => {
    const { order, trackingToken } = (await placeOrder(pickupBody({ items: [{ productId: cokeId, modifiers: [], quantity: 2 }] }))).json();
    await req("PUT", `/v1/merchants/${merchantId}/menu/products/${cokeId}`, {
      token: owner,
      payload: { name: "Coca-Cola 2,25 L", priceMinor: 500000, variants: [], modifierGroups: [] },
    });
    const tracked = (await req("GET", `/v1/public/orders/${order.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(tracked.items[0]).toMatchObject({ productName: "Coca-Cola 1,5 L", unitPriceMinor: 350000, totalMinor: 700000 });
  });
});

describe("avisos al comercio y vencimiento", () => {
  const pulse = async (token = owner) => req("GET", `/v1/merchants/${merchantId}/orders/pulse`, { token });

  it("el pedido nace con plazo de aceptación y sin ver", async () => {
    const before = Date.now();
    const { order } = (await placeOrder(pickupBody())).json();
    expect(order.acknowledgedAt).toBeNull();
    const deadline = new Date(order.acceptDeadlineAt).getTime();
    expect(deadline).toBeGreaterThanOrEqual(before + DEFAULT_ACCEPT_TIMEOUT_MS - 1000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + DEFAULT_ACCEPT_TIMEOUT_MS + 1000);
  });

  it("pulse: lista los pedidos esperando, y la versión cambia cuando cambia un pedido", async () => {
    const { order } = (await placeOrder(pickupBody())).json();
    const first = (await pulse()).json();
    expect(first.waiting).toContainEqual(expect.objectContaining({ id: order.id, code: order.code, acknowledged: false }));
    expect(first.activeCount).toBeGreaterThan(0);

    await req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, { token: owner, payload: { to: "ACCEPTED" } });
    const second = (await pulse()).json();
    expect(second.version).not.toBe(first.version);
    expect(second.waiting.map((w: { id: string }) => w.id)).not.toContain(order.id);
  });

  it("ack: marca como visto una sola vez, ignora pedidos ajenos y apaga la alarma", async () => {
    const { order } = (await placeOrder(pickupBody())).json();
    const ack = (ids: string[], token = owner) =>
      req("POST", `/v1/merchants/${merchantId}/orders/ack`, { token, payload: { orderIds: ids } });

    expect((await ack([order.id, crypto.randomUUID()])).json()).toEqual({ acknowledged: 1 });
    expect((await ack([order.id])).json()).toEqual({ acknowledged: 0 });
    const waiting = (await pulse()).json().waiting.find((w: { id: string }) => w.id === order.id);
    expect(waiting).toMatchObject({ acknowledged: true });
    expect((await ack([order.id], stranger)).statusCode).toBe(404);
  });

  it("aceptar también lo marca como visto", async () => {
    const { order } = (await placeOrder(pickupBody())).json();
    const accepted = (
      await req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, { token: owner, payload: { to: "ACCEPTED" } })
    ).json();
    expect(accepted.acknowledgedAt).toEqual(expect.any(String));
  });

  it("un usuario ajeno no ve el pulse", async () => {
    expect((await pulse(stranger)).statusCode).toBe(404);
  });

  it("vence solo los pedidos sin aceptar pasado el plazo, una sola vez, y el cliente ve el motivo", async () => {
    const res = (await placeOrder(pickupBody())).json();
    const accepted = (await placeOrder(pickupBody())).json().order;
    await req("POST", `/v1/merchants/${merchantId}/orders/${accepted.id}/transition`, { token: owner, payload: { to: "ACCEPTED" } });

    // Antes del plazo no vence.
    expect(await expireOverdueOrders(ctx.db, new Date(Date.now() + 60_000))).toBe(0);

    const later = new Date(new Date(res.order.acceptDeadlineAt).getTime() + 1000);
    expect(await expireOverdueOrders(ctx.db, later)).toBeGreaterThanOrEqual(1);
    expect(await expireOverdueOrders(ctx.db, later)).toBe(0);

    const seen = (
      await req("GET", `/v1/public/orders/${res.order.id}`, { headers: { "x-order-token": res.trackingToken } })
    ).json();
    expect(seen).toMatchObject({ status: "EXPIRED", statusReason: EXPIRED_REASON });
    expect(seen.events.at(-1)).toMatchObject({ fromStatus: "PLACED", toStatus: "EXPIRED", actorType: "SYSTEM" });

    const stillAccepted = (await req("GET", `/v1/merchants/${merchantId}/orders`, { token: owner })).json();
    expect(stillAccepted.find((o: { id: string }) => o.id === accepted.id)).toMatchObject({ status: "PREPARING" });
  });

  it("respeta un plazo configurado al crear", async () => {
    const now = new Date();
    const { order } = await createOrder(ctx.db, serviceInput(), newKey(), {
      secret: "test-order-token-secret",
      acceptTimeoutMs: 5 * 60 * 1000,
      now,
    });
    expect(order.acceptDeadlineAt).toBe(new Date(now.getTime() + 5 * 60 * 1000).toISOString());
  });
});

describe("avisos push (outbox)", () => {
  const sub = (n: number) => ({
    endpoint: `https://push.example.test/sub-${n}-${Date.now()}`,
    keys: { p256dh: "BPubKeyForTestsOnly-0123456789", auth: "authsecret01" },
  });
  const register = (body: ReturnType<typeof sub>, token = owner) =>
    req("POST", `/v1/merchants/${merchantId}/push-subscriptions`, { token, payload: body });
  const fakeSender = (result: (endpoint: string) => PushResult) => {
    const sent: Array<{ endpoint: string; title: string }> = [];
    const sender: PushSender = {
      send: async (s, payload) => {
        sent.push({ endpoint: s.endpoint, title: payload.title });
        return result(s.endpoint);
      },
    };
    return { sender, sent };
  };
  // El aviso al comercio; cada pedido deja también la alerta al admin (ADR 0060), que sale a los 3 minutos.
  const outboxFor = async (orderId: string) =>
    (await ctx.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.orderId, orderId), eq(notificationOutbox.kind, "ORDER_PLACED"))))[0]!;
  const clearSubs = () => ctx.db.delete(pushSubscriptions).where(eq(pushSubscriptions.merchantId, merchantId));
  // Vacía lo que hayan dejado tests anteriores.
  const drain = () => processOutbox(ctx.db, null, new Date(Date.now() + 3_600_000), 1000);

  it("clave pública: null sin VAPID configurado", async () => {
    expect((await req("GET", "/v1/push/public-key")).json()).toEqual({ publicKey: null });
  });

  it("registrar: solo miembros del comercio, endpoint https, idempotente", async () => {
    await clearSubs();
    const body = sub(1);
    expect((await register(body)).statusCode).toBe(204);
    expect((await register(body)).statusCode).toBe(204);
    expect((await register(body, stranger)).statusCode).toBe(404);
    expect((await register({ ...body, endpoint: "http://inseguro.test/x" })).statusCode).toBe(400);
    const rows = await ctx.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.merchantId, merchantId));
    expect(rows).toHaveLength(1);
  });

  it("crear un pedido deja el aviso en la outbox y el worker lo envía", async () => {
    await drain();
    await clearSubs();
    await register(sub(2));
    const { order } = (await placeOrder(pickupBody())).json();
    expect(await outboxFor(order.id)).toMatchObject({ kind: "ORDER_PLACED", status: "PENDING" });

    const { sender, sent } = fakeSender(() => ({ ok: true }));
    expect(await processOutbox(ctx.db, sender)).toBe(1);
    expect(sent).toEqual([expect.objectContaining({ title: `Pedido nuevo · ${order.code}` })]);
    expect(await outboxFor(order.id)).toMatchObject({ status: "SENT", deliveredCount: 1, attempts: 1 });
    expect(await processOutbox(ctx.db, sender)).toBe(0);
  });

  it("suscripción vencida (410) se borra; sin dispositivos queda SKIPPED", async () => {
    await clearSubs();
    await register(sub(3));
    const { order } = (await placeOrder(pickupBody())).json();
    const { sender } = fakeSender(() => ({ ok: false, gone: true, error: "HTTP 410" }));
    await processOutbox(ctx.db, sender);
    expect(await outboxFor(order.id)).toMatchObject({ status: "SKIPPED", deliveredCount: 0 });
    expect(await ctx.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.merchantId, merchantId))).toHaveLength(0);
  });

  it("errores transitorios: reintenta con espera y falla tras el máximo de intentos", async () => {
    await clearSubs();
    await register(sub(4));
    const { order } = (await placeOrder(pickupBody())).json();
    const { sender, sent } = fakeSender(() => ({ ok: false, gone: false, error: "HTTP 503" }));
    // Las alertas al admin (ADR 0060) saldrían en el medio al avanzar el reloj: este test es del aviso al comercio.
    await ctx.db.update(notificationOutbox).set({ status: "SKIPPED" }).where(and(eq(notificationOutbox.kind, "ORDER_UNSEEN"), eq(notificationOutbox.status, "PENDING")));

    let now = new Date();
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      expect(await processOutbox(ctx.db, sender, now)).toBe(1);
      const row = await outboxFor(order.id);
      expect(row.attempts).toBe(i);
      if (i < MAX_ATTEMPTS) {
        expect(row).toMatchObject({ status: "PENDING", lastError: "HTTP 503" });
        expect(await processOutbox(ctx.db, sender, now)).toBe(0); // todavía no es hora del reintento
        now = row.nextAttemptAt;
      } else {
        expect(row).toMatchObject({ status: "FAILED" });
      }
    }
    expect(sent).toHaveLength(MAX_ATTEMPTS);
  });

  it("sin push configurado, los avisos se omiten (SKIPPED) sin trabar la cola", async () => {
    const { order } = (await placeOrder(pickupBody())).json();
    await processOutbox(ctx.db, null);
    expect(await outboxFor(order.id)).toMatchObject({ status: "SKIPPED" });
  });

  it("aviso de prueba y baja del navegador", async () => {
    await drain();
    await clearSubs();
    const body = sub(5);
    await register(body);
    expect((await req("POST", `/v1/merchants/${merchantId}/push-subscriptions/test`, { token: owner })).statusCode).toBe(202);
    const { sender, sent } = fakeSender(() => ({ ok: true }));
    await processOutbox(ctx.db, sender);
    expect(sent).toEqual([expect.objectContaining({ title: "Voyya: aviso de prueba", endpoint: body.endpoint })]);

    const remove = await req("POST", `/v1/merchants/${merchantId}/push-subscriptions/remove`, { token: owner, payload: { endpoint: body.endpoint } });
    expect(remove.statusCode).toBe(204);
    expect(await ctx.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.merchantId, merchantId))).toHaveLength(0);
  });

  it("cada dispositivo elige qué avisos recibe (ADR 0070); la prueba llega siempre", async () => {
    await drain();
    await clearSubs();
    const muted = sub(6);
    const all = sub(7);
    await register(muted);
    await register(all);
    const prefs = `/v1/merchants/${merchantId}/push-subscriptions/preferences`;

    // Sin elegir nada, recibe todo.
    expect((await req("GET", `${prefs}?endpoint=${encodeURIComponent(muted.endpoint)}`, { token: owner })).json()).toEqual({ mutedTopics: [] });
    const put = await req("PUT", prefs, { token: owner, payload: { endpoint: muted.endpoint, mutedTopics: ["ORDERS", "CHAT", "ORDERS"] } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ mutedTopics: ["ORDERS", "CHAT"] });
    expect((await req("GET", `${prefs}?endpoint=${encodeURIComponent(muted.endpoint)}`, { token: owner })).json()).toEqual({
      mutedTopics: ["ORDERS", "CHAT"],
    });
    // Un tema que no existe, o un dispositivo que no es del comercio.
    expect((await req("PUT", prefs, { token: owner, payload: { endpoint: muted.endpoint, mutedTopics: ["OTRO"] } })).statusCode).toBe(400);
    expect((await req("PUT", prefs, { token: owner, payload: { endpoint: "https://push.example.test/ajeno", mutedTopics: [] } })).statusCode).toBe(404);

    // El pedido nuevo llega solo al dispositivo que no lo apagó.
    await placeOrder(pickupBody());
    const { sender, sent } = fakeSender(() => ({ ok: true }));
    await processOutbox(ctx.db, sender);
    expect(sent.map((x) => x.endpoint)).toEqual([all.endpoint]);

    // La prueba llega a los dos.
    await req("POST", `/v1/merchants/${merchantId}/push-subscriptions/test`, { token: owner });
    sent.length = 0;
    await processOutbox(ctx.db, sender);
    expect(sent.map((x) => x.endpoint).sort()).toEqual([muted.endpoint, all.endpoint].sort());
  });
});

describe("límites anti-abuso por teléfono (ADR 0010)", () => {
  const secret = "test-order-token-secret";
  const withPhone = (phone: string) =>
    ({ ...pickupBody(), customer: { name: "Abuso", phone } }) as unknown as Parameters<typeof createOrder>[1];

  it("pedidos en curso por teléfono en el comercio: el mismo número con otro formato cuenta igual", async () => {
    const limits = { maxActivePerPhone: 2, maxDailyPerPhone: 0 };
    await createOrder(ctx.db, withPhone("3491 700-001"), newKey(), { secret, limits });
    await createOrder(ctx.db, withPhone("3491700001"), newKey(), { secret, limits });
    const third = createOrder(ctx.db, withPhone("(3491) 700 001"), newKey(), { secret, limits });
    await expect(third).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED", details: { reason: "TOO_MANY_ACTIVE_ORDERS" } });

    // Otro teléfono no se ve afectado.
    await expect(createOrder(ctx.db, withPhone("3491 700-002"), newKey(), { secret, limits })).resolves.toBeTruthy();
  });

  it("un pedido finalizado libera el cupo de pedidos en curso", async () => {
    const limits = { maxActivePerPhone: 1, maxDailyPerPhone: 0 };
    const first = await createOrder(ctx.db, withPhone("3491 700-010"), newKey(), { secret, limits });
    await expect(createOrder(ctx.db, withPhone("3491 700-010"), newKey(), { secret, limits })).rejects.toMatchObject({ statusCode: 429 });
    await req("POST", `/v1/public/orders/${first.order.id}/cancel`, { headers: { "x-order-token": first.trackingToken }, payload: {} });
    await expect(createOrder(ctx.db, withPhone("3491 700-010"), newKey(), { secret, limits })).resolves.toBeTruthy();
  });

  it("máximo diario por teléfono", async () => {
    const limits = { maxActivePerPhone: 0, maxDailyPerPhone: 2 };
    await createOrder(ctx.db, withPhone("3491 700-020"), newKey(), { secret, limits });
    await createOrder(ctx.db, withPhone("3491 700-020"), newKey(), { secret, limits });
    await expect(createOrder(ctx.db, withPhone("3491 700-020"), newKey(), { secret, limits })).rejects.toMatchObject({
      statusCode: 429,
      details: { reason: "DAILY_LIMIT" },
    });
  });

  it("un reintento con la misma Idempotency-Key no cuenta como pedido nuevo", async () => {
    const limits = { maxActivePerPhone: 1, maxDailyPerPhone: 0 };
    const key = newKey();
    const first = await createOrder(ctx.db, withPhone("3491 700-030"), key, { secret, limits });
    const again = await createOrder(ctx.db, withPhone("3491 700-030"), key, { secret, limits });
    expect(again).toMatchObject({ replayed: true, order: { id: first.order.id } });
  });
});

describe("pedidos programados (ADR 0011)", () => {
  const secret = "test-order-token-secret";
  const input = (over: Body = {}) => serviceInput(over);
  // Lunes 2026-11-30 10:00 en Argentina (13:00 UTC). La sucursal abre solo los lunes 12:00–14:00.
  const now = new Date("2026-11-30T13:00:00Z");
  const noon = "2026-11-30T15:00:00.000Z"; // 12:00 local
  const branchUrl = () => `/v1/merchants/${merchantId}/branches/${branchId}`;

  beforeAll(async () => {
    await req("PUT", `${branchUrl()}/hours`, { token: owner, payload: { ranges: [{ weekday: 1, opensAt: "12:00", closesAt: "14:00" }] } });
  });
  afterAll(async () => {
    await req("PUT", `${branchUrl()}/hours`, { token: owner, payload: { ranges: ALL_DAY } });
    await req("PATCH", branchUrl(), { token: owner, payload: { scheduling: { enabled: false, slotCapacity: null } } });
  });

  it("sin programados habilitados → 409 SCHEDULING_DISABLED", async () => {
    await expect(createOrder(ctx.db, input({ scheduledFor: noon }), newKey(), { secret, now })).rejects.toMatchObject({
      statusCode: 409,
      details: { reason: "SCHEDULING_DISABLED" },
    });
  });

  it("el comercio configura la programación (validada)", async () => {
    const bad = await req("PATCH", branchUrl(), { token: owner, payload: { scheduling: { leadMinutes: 5 } } });
    expect(bad.statusCode).toBe(400);
    const res = await req("PATCH", branchUrl(), {
      token: owner,
      payload: { scheduling: { enabled: true, leadMinutes: 60, maxDays: 2, slotCapacity: 1 } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().scheduling).toEqual({ enabled: true, leadMinutes: 60, maxDays: 2, slotCapacity: 1, scheduledOnly: false });
  });

  it("cerrado ahora: sin franja → BRANCH_CLOSED avisando que se puede programar", async () => {
    await expect(createOrder(ctx.db, input(), newKey(), { secret, now })).rejects.toMatchObject({
      details: { reason: "BRANCH_CLOSED", schedulingAvailable: true },
    });
  });

  it("programa en una franja válida; el plazo de aceptación es 30 min antes", async () => {
    const { order } = await createOrder(ctx.db, input({ scheduledFor: noon }), newKey(), { secret, now });
    expect(order).toMatchObject({ status: "PLACED", scheduledFor: noon, acceptDeadlineAt: "2026-11-30T14:30:00.000Z" });

    // Aceptar un programado no lo manda a la cocina: queda aceptado, con un recordatorio una hora antes.
    const go = (to: string) => req("POST", `/v1/merchants/${merchantId}/orders/${order.id}/transition`, { token: owner, payload: { to } });
    expect((await go("ACCEPTED")).json().status).toBe("ACCEPTED");
    const reminder = async () =>
      (await ctx.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.orderId, order.id), eq(notificationOutbox.kind, "SCHEDULED_REMINDER"))))[0]!;
    expect(await reminder()).toMatchObject({ status: "PENDING", audience: "MERCHANT", payload: { tag: `scheduled-${order.id}` } });
    // Empezarlo descarta el recordatorio: ya no hace falta.
    expect((await go("PREPARING")).json().status).toBe("PREPARING");
    expect((await reminder()).status).toBe("SKIPPED");
  });

  it("franja desalineada, fuera de horario o antes de la anticipación → SLOT_UNAVAILABLE", async () => {
    for (const at of ["2026-11-30T15:15:00Z", "2026-11-30T17:00:00Z", "2026-11-30T13:30:00Z", "not-a-date"]) {
      await expect(createOrder(ctx.db, input({ scheduledFor: at }), newKey(), { secret, now })).rejects.toMatchObject({
        details: { reason: "SLOT_UNAVAILABLE" },
      });
    }
  });

  it("respeta el cupo por franja; cancelar libera el lugar", async () => {
    const slot = "2026-11-30T15:30:00.000Z";
    const first = await createOrder(ctx.db, input({ scheduledFor: slot }), newKey(), { secret, now });
    await expect(createOrder(ctx.db, input({ scheduledFor: slot }), newKey(), { secret, now })).rejects.toMatchObject({
      details: { reason: "SLOT_FULL" },
    });
    const slots = await listBranchSlots(ctx.db, "pizzeria-don-pepe", branchId, now);
    expect(slots.slots.find((x) => x.startsAt === slot)).toEqual({ startsAt: slot, available: false });
    expect(slots.slots.find((x) => x.startsAt === "2026-11-30T16:00:00.000Z")?.available).toBe(true);

    await req("POST", `/v1/public/orders/${first.order.id}/cancel`, { headers: { "x-order-token": first.trackingToken }, payload: {} });
    await expect(createOrder(ctx.db, input({ scheduledFor: slot }), newKey(), { secret, now })).resolves.toBeTruthy();
  });

  it("dos pedidos simultáneos a la misma franja: entra uno solo", async () => {
    const slot = "2026-11-30T16:30:00.000Z";
    const results = await Promise.allSettled([
      createOrder(ctx.db, input({ scheduledFor: slot }), newKey(), { secret, now }),
      createOrder(ctx.db, input({ scheduledFor: slot }), newKey(), { secret, now }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("GET .../slots: franjas públicas de la sucursal", async () => {
    const res = await req("GET", `/v1/public/merchants/pizzeria-don-pepe/branches/${branchId}/slots`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ timezone: expect.any(String), slots: expect.any(Array) });
    const missing = await req("GET", `/v1/public/merchants/pizzeria-don-pepe/branches/${merchantId}/slots`);
    expect(missing.statusCode).toBe(404);
  });
});

describe("pago por transferencia y confirmación de cobro (ADR 0011)", () => {
  const settings = `/v1/merchants/${"__ID__"}/payment-settings`;
  const url = () => settings.replace("__ID__", merchantId);
  const order = (over: Body = {}) => placeOrder(pickupBody(over));
  const confirm = (orderId: string, token = owner) =>
    req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/payment/confirm`, { token });

  afterAll(async () => {
    await req("PUT", url(), { token: owner, payload: { acceptsCash: true, acceptsTransfer: false, transfer: null } });
  });

  it("sin transferencia configurada → 409 PAYMENT_METHOD_NOT_AVAILABLE", async () => {
    const res = await order({ paymentMethod: "TRANSFER" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.reason).toBe("PAYMENT_METHOD_NOT_AVAILABLE");
  });

  it("valida la configuración de medios de pago", async () => {
    const put = (payload: Body, token = owner) => req("PUT", url(), { token, payload });
    expect((await put({ acceptsCash: false, acceptsTransfer: false })).statusCode).toBe(400);
    expect((await put({ acceptsCash: true, acceptsTransfer: true, transfer: { holder: "José Pérez" } })).statusCode).toBe(400);
    expect((await put({ acceptsCash: true, acceptsTransfer: true, transfer: { alias: "don.pepe" } })).statusCode).toBe(400);
    expect((await put({ acceptsCash: true, acceptsTransfer: true, transfer: { cbu: "123", holder: "José" } })).statusCode).toBe(400);
    expect((await put({ acceptsCash: true, acceptsTransfer: false }, stranger)).statusCode).not.toBe(200);

    const ok = await put({
      acceptsCash: true,
      acceptsTransfer: true,
      transfer: { alias: " don.pepe.mp ", cbu: "0000003100-0123456789-01", holder: "José Pérez" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().payment).toEqual({
      acceptsCash: true,
      acceptsTransfer: true,
      acceptsCard: false,
      cardExempt: false,
      transfer: { alias: "don.pepe.mp", cbu: "0000003100012345678901", holder: "José Pérez" },
    });
  });

  it("el menú público dice qué medios acepta, sin los datos de la cuenta", async () => {
    const menu = (await req("GET", "/v1/public/merchants/pizzeria-don-pepe")).json();
    expect(menu.merchant.payment).toEqual({ cash: true, transfer: true, card: false });
    expect(JSON.stringify(menu)).not.toContain("don.pepe.mp");
  });

  it("pedido por transferencia: el cliente ve los datos (snapshot) y el comercio confirma una vez", async () => {
    const res = await order({ paymentMethod: "TRANSFER" });
    expect(res.statusCode).toBe(201);
    const { order: created, trackingToken } = res.json();
    expect(created).toMatchObject({
      paymentMethod: "TRANSFER",
      paymentStatus: "PENDING",
      transfer: { alias: "don.pepe.mp", holder: "José Pérez" },
      paymentConfirmedAt: null,
    });

    // Cambiar la cuenta después no cambia el pedido.
    await req("PUT", url(), { token: owner, payload: { acceptsCash: true, acceptsTransfer: true, transfer: { alias: "otro.alias", holder: "Otro" } } });
    const tracked = (await req("GET", `/v1/public/orders/${created.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(tracked.transfer.alias).toBe("don.pepe.mp");

    expect((await confirm(created.id, stranger)).statusCode).not.toBe(200);
    const confirmed = await confirm(created.id);
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toMatchObject({ paymentStatus: "APPROVED", paymentConfirmedAt: expect.any(String) });
    const again = await confirm(created.id);
    expect(again.json().paymentConfirmedAt).toBe(confirmed.json().paymentConfirmedAt);
  });

  it("efectivo rechazado: el pago pasa a cancelado y ya no se confirma; la transferencia sigue confirmable", async () => {
    const reject = (id: string) =>
      req("POST", `/v1/merchants/${merchantId}/orders/${id}/transition`, { token: owner, payload: { to: "REJECTED", reason: "Sin stock" } });

    const cash = (await order()).json().order;
    expect(cash.paymentMethod).toBe("CASH");
    expect((await reject(cash.id)).json().paymentStatus).toBe("CANCELLED");
    const late = await confirm(cash.id);
    expect(late.statusCode).toBe(409);
    expect(late.json().error.details.reason).toBe("INVALID_PAYMENT_STATUS");

    const transfer = (await order({ paymentMethod: "TRANSFER" })).json().order;
    expect((await reject(transfer.id)).json().paymentStatus).toBe("PENDING");
    expect((await confirm(transfer.id)).json().paymentStatus).toBe("APPROVED");
  });

  it("comprobante opcional (ADR 0043): el cliente lo sube o lo reemplaza, el comercio lo ve y el pago sigue pendiente", async () => {
    const shot = await sharp({ create: { width: 540, height: 1200, channels: 3, background: "#eee" } }).png().toBuffer();
    const upload = (orderId: string, token: string) => {
      const boundary = `----pedilo${Math.random()}`;
      return ctx.app.inject({
        method: "PUT",
        url: `/v1/public/orders/${orderId}/transfer-receipt`,
        headers: { "x-order-token": token, "content-type": `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.concat([
          Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="c.png"\r\nContent-Type: image/png\r\n\r\n`),
          shot,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
    };

    const { order: created, trackingToken } = (await order({ paymentMethod: "TRANSFER" })).json();
    expect(created.transferReceipt).toBeNull();
    expect((await upload(created.id, "token-que-no-es-del-pedido")).statusCode).toBe(404);

    const first = await upload(created.id, trackingToken);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      paymentStatus: "PENDING",
      transferReceipt: { url: expect.stringMatching(/^\/media\/merchants\/.+\/receipt-[0-9a-f]{32}-[0-9a-f]+\.webp$/), uploadedAt: expect.any(String) },
    });
    const second = (await upload(created.id, trackingToken)).json();
    expect(second.transferReceipt.url).not.toBe(first.json().transferReceipt.url);
    // El archivo anterior se borra al reemplazarlo.
    expect((await ctx.app.inject({ method: "GET", url: first.json().transferReceipt.url })).statusCode).toBe(404);

    const board = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=active`, { token: owner })).json();
    const seen = board.find((o: { id: string }) => o.id === created.id);
    expect(seen.transferReceipt.url).toBe(second.transferReceipt.url);

    await confirm(created.id);
    const late = await upload(created.id, trackingToken);
    expect(late.statusCode).toBe(409);
    expect(late.json().error.details.reason).toBe("PAYMENT_NOT_PENDING");

    const cash = (await order()).json();
    const notTransfer = await upload(cash.order.id, cash.trackingToken);
    expect(notTransfer.statusCode).toBe(409);
    expect(notTransfer.json().error.details.reason).toBe("NOT_A_TRANSFER");
  });

  it("sin efectivo habilitado → 409 al pedir en efectivo", async () => {
    await req("PUT", url(), { token: owner, payload: { acceptsCash: false, acceptsTransfer: true, transfer: { alias: "x.y.z", holder: "José" } } });
    const res = await order();
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.reason).toBe("PAYMENT_METHOD_NOT_AVAILABLE");
  });
});

describe("«Lo más pedido» en el menú público", () => {
  const popular = async () => (await req("GET", "/v1/public/merchants/pizzeria-don-pepe")).json().popularProductIds as string[];
  const onlyCoke = () => pickupBody({ items: [{ productId: cokeId, modifiers: [], quantity: 1 }] });
  const ageAllOrders = () =>
    ctx.db
      .update(orders)
      .set({ createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000) })
      .where(eq(orders.merchantId, merchantId));

  // Los pedidos de los tests anteriores quedan fuera de la ventana: se arranca de cero.
  beforeAll(ageAllOrders);

  it("cuenta solo pedidos completados y pide al menos 3", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await placeOrder(onlyCoke());
      expect(res.statusCode).toBe(201);
      ids.push(res.json().order.id);
    }
    // Recibidos pero sin completar: todavía no cuentan.
    expect(await popular()).toEqual([]);
    await ctx.db.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, ids[0]!));
    await ctx.db.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, ids[1]!));
    expect(await popular()).toEqual([]);

    await ctx.db.update(orders).set({ status: "PICKED_UP" }).where(eq(orders.id, ids[2]!));
    expect(await popular()).toEqual([cokeId]);
  });

  it("los pedidos de hace más de 14 días no cuentan", async () => {
    await ageAllOrders();
    expect(await popular()).toEqual([]);
  });
});

describe("eliminar la cuenta del cliente (backlog 1.7)", () => {
  /** Cliente propio, para no tocar al comprador de los demás tests. */
  const newCustomer = async () => {
    const { token, userId } = await ctx.tokenFor();
    await ctx.db.insert(users).values({ id: userId });
    await ctx.db.insert(customerProfiles).values({ userId, displayName: "Carla Ruiz", phone: "3491 444-000" });
    return { token, userId };
  };
  const orderAs = (token: string, body: Body) =>
    req("POST", "/v1/public/orders", { token, payload: body, headers: { "idempotency-key": newKey() } });
  const deleteMe = (token: string) => req("DELETE", "/v1/customer/me", { token });

  it("con un pedido en curso no se puede; terminado, se borra todo y el pedido queda sin datos personales", async () => {
    const { token, userId } = await newCustomer();
    const address = await req("POST", "/v1/customer/me/addresses", {
      token,
      payload: { label: "HOME", line: "Belgrano 456", notes: "Timbre B", location: { lat: -29.23, lng: -61.77 } },
    });
    expect(address.statusCode).toBe(201);

    const placed = await orderAs(
      token,
      pickupBody({ fulfillmentType: "DELIVERY", deliveryZoneId: zoneId, deliveryAddress: { line: "Belgrano 456", notes: "Timbre B" }, notes: "Sin sal",
        recipient: { name: "Lucía Ruiz", phone: "3491 444-222" } }),
    );
    expect(placed.statusCode).toBe(201);
    const orderId = placed.json().order.id as string;

    const blocked = await deleteMe(token);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.details.reason).toBe("ACTIVE_ORDERS");

    await ctx.db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, orderId));
    await ctx.db.insert(merchantRatings).values({ orderId, orderCode: "P-TEST", merchantId, customerUserId: userId, stars: 4, comment: "Todo rico, Carla" });

    expect((await deleteMe(token)).statusCode).toBe(204);

    const [order] = await ctx.db.select().from(orders).where(eq(orders.id, orderId));
    expect(order).toMatchObject({
      customerUserId: null,
      customerName: "Cuenta eliminada",
      customerPhone: "",
      recipient: null,
      deliveryAddressLine: "Dirección eliminada",
      deliveryAddressNotes: null,
      notes: null,
      totalMinor: placed.json().order.totalMinor,
    });
    expect(await ctx.db.select().from(users).where(eq(users.id, userId))).toEqual([]);
    expect(await ctx.db.select().from(customerProfiles).where(eq(customerProfiles.userId, userId))).toEqual([]);
    expect(await ctx.db.select().from(customerAddresses).where(eq(customerAddresses.userId, userId))).toEqual([]);
    const [rating] = await ctx.db.select().from(merchantRatings).where(eq(merchantRatings.orderId, orderId));
    expect(rating).toMatchObject({ stars: 4, comment: null });
  });

  it("las cuentas del equipo de Voyya, de comercios o de repartidores se dan de baja por soporte", async () => {
    const adminRes = await deleteMe(admin);
    expect(adminRes.statusCode).toBe(409);
    expect(adminRes.json().error.details.reason).toBe("ACCOUNT_HAS_ROLES");
    const ownerRes = await deleteMe(owner);
    expect(ownerRes.statusCode).toBe(409);
    expect(ownerRes.json().error.details.reason).toBe("ACCOUNT_HAS_ROLES");
  });

  it("sin sesión → 401", async () => {
    expect((await req("DELETE", "/v1/customer/me")).statusCode).toBe(401);
  });
});

describe("reglas del checkout (ADR 0037)", () => {
  const onlyCoke = (over: Body = {}) => pickupBody({ items: [{ productId: cokeId, modifiers: [], quantity: 1 }], ...over });

  it("+18: sin confirmar la edad no se puede pedir; confirmada, queda en el pedido", async () => {
    await ctx.db.update(products).set({ ageRestricted: true }).where(eq(products.id, cokeId));
    try {
      const menu = (await req("GET", "/v1/public/merchants/pizzeria-don-pepe")).json();
      const coke = menu.sections.flatMap((s: { products: Array<{ id: string; ageRestricted: boolean }> }) => s.products).find((p: { id: string }) => p.id === cokeId);
      expect(coke.ageRestricted).toBe(true);

      const blocked = await placeOrder(onlyCoke());
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().error.details.reason).toBe("AGE_CONFIRMATION_REQUIRED");

      const ok = await placeOrder(onlyCoke({ ageConfirmed: true }));
      expect(ok.statusCode).toBe(201);
      expect(ok.json().order.ageConfirmed).toBe(true);
    } finally {
      await ctx.db.update(products).set({ ageRestricted: false }).where(eq(products.id, cokeId));
    }
  });

  it("«¿Con cuánto pagás?»: tiene que cubrir el total y queda en el pedido", async () => {
    const short = await placeOrder(onlyCoke({ cashPaysWithMinor: 100 }));
    expect(short.statusCode).toBe(400);
    expect(short.json().error.details.field).toBe("cashPaysWithMinor");

    const ok = await placeOrder(onlyCoke({ cashPaysWithMinor: 10_000_000 }));
    expect(ok.statusCode).toBe(201);
    expect(ok.json().order.cashPaysWithMinor).toBe(10_000_000);
  });

  it("zonas con radio: piden el punto en el mapa y rechazan direcciones fuera de alcance", async () => {
    const [branchBefore] = await ctx.db.select().from(branches).where(eq(branches.id, branchId));
    await ctx.db.update(branches).set({ lat: -29.23, lng: -61.77 }).where(eq(branches.id, branchId));
    const patch = await req("PATCH", `/v1/merchants/${merchantId}/branches/${branchId}/zones/${zoneId}`, {
      token: owner,
      payload: { maxDistanceM: 2000 },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().maxDistanceM).toBe(2000);
    try {
      const delivery = (location?: { lat: number; lng: number }) =>
        // El pedido completo supera el mínimo de la zona.
        pickupBody({ fulfillmentType: "DELIVERY", deliveryZoneId: zoneId, deliveryAddress: { line: "Belgrano 456", ...(location && { location }) } });

      const noPin = await placeOrder(delivery());
      expect(noPin.statusCode).toBe(409);
      expect(noPin.json().error.details.reason).toBe("LOCATION_REQUIRED");

      const far = await placeOrder(delivery({ lat: -29.19, lng: -61.77 }));
      expect(far.statusCode).toBe(409);
      expect(far.json().error.details.reason).toBe("OUT_OF_ZONE");

      expect((await placeOrder(delivery({ lat: -29.22, lng: -61.77 }))).statusCode).toBe(201);
    } finally {
      await ctx.db.update(deliveryZones).set({ maxDistanceM: null }).where(eq(deliveryZones.id, zoneId));
      await ctx.db.update(branches).set({ lat: branchBefore!.lat, lng: branchBefore!.lng }).where(eq(branches.id, branchId));
    }
  });
});

describe("control de fugas (ADR 0038)", () => {
  const reject = (id: string) =>
    req("POST", `/v1/merchants/${merchantId}/orders/${id}/transition`, { token: owner, payload: { to: "REJECTED", reason: "Sin stock" } });
  const answer = (id: string, token: string, delivered: boolean) =>
    req("POST", `/v1/public/orders/${id}/leak-check`, { headers: { "x-order-token": token }, payload: { delivered } });

  it("si el comercio rechaza, se le pregunta al cliente un rato después y puede contestar una sola vez", async () => {
    const placed = (await placeOrder(pickupBody())).json();
    const { id } = placed.order as { id: string };
    const token = placed.trackingToken as string;

    // Antes de que el comercio cancele, no aplica.
    expect((await answer(id, token, true)).json().error.details.reason).toBe("LEAK_CHECK_NOT_APPLICABLE");

    expect((await reject(id)).statusCode).toBe(200);
    const [push] = await ctx.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.orderId, id), eq(notificationOutbox.kind, "LEAK_CHECK")));
    expect(push).toMatchObject({ audience: "CUSTOMER", status: "PENDING" });
    // Programado para dentro de una hora, no enseguida.
    expect(push!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50 * 60 * 1000);

    const tracked = (await req("GET", `/v1/public/orders/${id}`, { headers: { "x-order-token": token } })).json();
    expect(tracked.leakCheck).toMatchObject({ answer: null, askableUntil: expect.any(String) });

    // El comercio no ve la pregunta ni la respuesta.
    const merchantList = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=done`, { token: owner })).json() as Array<Record<string, unknown>>;
    expect(merchantList.find((o) => o.id === id)).not.toHaveProperty("leakCheck");

    expect((await answer(id, "x".repeat(43), true)).statusCode).toBe(404);
    const ok = await answer(id, token, true);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ answer: "DELIVERED" });
    expect((await answer(id, token, false)).json().error.details.reason).toBe("LEAK_CHECK_ANSWERED");

    const report = (await req("GET", "/v1/admin/cancellations", { token: admin })).json();
    expect(report.possibleLeaks.map((l: { orderId: string }) => l.orderId)).toContain(id);
    const mine = report.merchants.find((m: { merchant: { id: string } }) => m.merchant.id === merchantId);
    expect(mine).toMatchObject({ possibleLeaks: 1, flagged: true });
    expect(mine.merchantCancellations).toBeGreaterThanOrEqual(1);
    expect(mine.receivedOrders).toBeGreaterThanOrEqual(mine.merchantCancellations);
  });

  it("si cancela el cliente, no se pregunta nada", async () => {
    const placed = (await placeOrder(pickupBody())).json();
    await req("POST", `/v1/public/orders/${placed.order.id}/cancel`, { headers: { "x-order-token": placed.trackingToken }, payload: {} });
    const rows = await ctx.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.orderId, placed.order.id), eq(notificationOutbox.kind, "LEAK_CHECK")));
    expect(rows).toEqual([]);
  });

  it("el reporte es solo para el admin", async () => {
    expect((await req("GET", "/v1/admin/cancellations", { token: owner })).statusCode).toBe(403);
  });
});

describe("control de fugas: plazo para cancelar, patrones y advertencias (ADR 0038)", () => {
  const transition = (id: string, to: string, reason?: string) =>
    req("POST", `/v1/merchants/${merchantId}/orders/${id}/transition`, { token: owner, payload: { to, ...(reason && { reason }) } });

  it("pasados 5 minutos de aceptado, el comercio no cancela: lo hace Voyya por código", async () => {
    const placed = (await placeOrder(pickupBody())).json();
    const { id, code } = placed.order as { id: string; code: string };
    expect((await transition(id, "ACCEPTED")).statusCode).toBe(200);
    await ctx.db
      .update(orderEvents)
      .set({ createdAt: new Date(Date.now() - 6 * 60 * 1000) })
      .where(and(eq(orderEvents.orderId, id), eq(orderEvents.toStatus, "ACCEPTED")));

    const blocked = await transition(id, "CANCELLED", "Se rompió el horno");
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.details.reason).toBe("CANCEL_WINDOW_CLOSED");

    expect((await req("POST", "/v1/admin/orders/cancel", { token: owner, payload: { merchantId, code, reason: "Se rompió el horno" } })).statusCode).toBe(403);
    const cancelled = await req("POST", "/v1/admin/orders/cancel", { token: admin, payload: { merchantId, code, reason: "Se rompió el horno" } });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ status: "CANCELLED", statusReason: "Cancelado por Voyya a pedido del comercio: Se rompió el horno" });
    // Cuenta como cancelación del comercio: también se le pregunta al cliente.
    const pushes = await ctx.db.select().from(notificationOutbox).where(and(eq(notificationOutbox.orderId, id), eq(notificationOutbox.kind, "LEAK_CHECK")));
    expect(pushes).toHaveLength(1);
  });

  it("marca al mismo cliente con 2 o más cancelaciones del mismo comercio", async () => {
    for (let i = 0; i < 2; i++) {
      const placed = (await placeOrder(pickupBody())).json();
      expect((await transition(placed.order.id, "REJECTED", "Sin stock")).statusCode).toBe(200);
    }
    const report = (await req("GET", "/v1/admin/cancellations", { token: admin })).json();
    const pair = report.repeatPairs.find((p: { merchant: { id: string } }) => p.merchant.id === merchantId);
    expect(pair).toMatchObject({ customerName: "Ana Gómez" });
    expect(pair.cancellations).toBeGreaterThanOrEqual(2);
    expect(report.cancelledAfterPickup).toEqual([]);
  });

  it("advertencias: 1 aviso, 2 baja en la lista, 3 pausa el local", async () => {
    const strike = () => req("POST", `/v1/admin/merchants/${merchantId}/strikes`, { token: admin, payload: { reason: "Muchas cancelaciones esta semana" } });
    expect((await req("POST", `/v1/admin/merchants/${merchantId}/strikes`, { token: owner, payload: { reason: "Muchas cancelaciones" } })).statusCode).toBe(403);

    expect((await strike()).json()).toEqual({ level: 1, suspended: false });
    const detail = (await req("GET", `/v1/merchants/${merchantId}`, { token: owner })).json();
    expect(detail.strikes).toEqual([{ level: 1, reason: "Muchas cancelaciones esta semana", createdAt: expect.any(String) }]);

    expect((await strike()).json()).toEqual({ level: 2, suspended: false });
    const report = (await req("GET", "/v1/admin/cancellations", { token: admin })).json();
    expect(report.merchants.find((m: { merchant: { id: string } }) => m.merchant.id === merchantId).strikes).toBe(2);

    expect((await strike()).json()).toEqual({ level: 3, suspended: true });
    expect((await req("GET", "/v1/public/merchants/pizzeria-don-pepe")).statusCode).toBe(404);
    // Pausado, ya no se lo puede advertir más.
    expect((await strike()).json().error.details.reason).toBe("INVALID_STATUS");
  });
});

describe("combos (ADR 0046)", () => {
  const products = `/v1/merchants/${"__M__"}/menu/products`;
  const url = () => products.replace("__M__", merchantId);
  const combo = (comboItems: Body[], name = "Combo pizza + gaseosa") =>
    req("POST", url(), { token: owner, payload: { name, priceMinor: 1_000_000, variants: [], modifierGroups: [], comboItems } });
  const setAvailable = (id: string, available: boolean) =>
    req("PATCH", `${url()}/${id}/availability`, { token: owner, payload: { available } });

  // Las advertencias de arriba lo dejaron suspendido.
  beforeAll(async () => {
    expect((await req("POST", `/v1/admin/merchants/${merchantId}/reactivate`, { token: admin })).statusCode).toBe(200);
  });

  it("se arma con productos del comercio, se vende a precio fijo y el pedido guarda lo que trae", async () => {
    const foreign = await combo([{ productId: "00000000-0000-4000-8000-000000000000", quantity: 1 }]);
    expect(foreign.statusCode, foreign.body).toBe(400);
    expect((await combo([{ productId: cokeId, quantity: 1 }, { productId: cokeId, quantity: 1 }])).statusCode).toBe(400);

    const created = await combo([{ productId: pizza.id, quantity: 1 }, { productId: cokeId, quantity: 2 }]);
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    expect(created.json().comboItems).toEqual([
      { productId: pizza.id, name: expect.any(String), quantity: 1, available: true },
      { productId: cokeId, name: expect.any(String), quantity: 2, available: true },
    ]);
    // Un combo no lleva otro combo, y lo que está dentro de un combo no se vuelve combo.
    expect((await combo([{ productId: id, quantity: 1 }], "Combo de combos")).statusCode).toBe(400);
    const coke = (await req("GET", `/v1/merchants/${merchantId}/menu`, { token: owner })).json().products.find((p: { id: string }) => p.id === cokeId);
    const asCombo = await req("PUT", `${url()}/${cokeId}`, {
      token: owner,
      payload: { name: coke.name, priceMinor: coke.priceMinor, variants: [], modifierGroups: [], comboItems: [{ productId: pizza.id, quantity: 1 }] },
    });
    expect(asCombo.statusCode).toBe(400);

    const order = await placeOrder({ ...pickupBody(), items: [{ productId: id, modifiers: [], quantity: 1 }] });
    expect(order.statusCode).toBe(201);
    expect(order.json().order.items[0]).toMatchObject({
      unitPriceMinor: 1_000_000,
      comboItems: [
        { name: expect.any(String), quantity: 1 },
        { name: expect.any(String), quantity: 2 },
      ],
    });

    // Si se pausa algo que trae, el combo no se vende.
    await setAvailable(cokeId, false);
    const menu = (await req("GET", "/v1/public/merchants/pizzeria-don-pepe")).json();
    const listed = menu.sections.flatMap((s: { products: Array<{ id: string; available: boolean }> }) => s.products).find((p: { id: string }) => p.id === id);
    expect(listed).toMatchObject({ available: false });
    expect((await placeOrder({ ...pickupBody(), items: [{ productId: id, modifiers: [], quantity: 1 }] })).statusCode).toBe(409);
    await setAvailable(cokeId, true);
    await req("PATCH", `${url()}/${id}/availability`, { token: owner, payload: { available: false } });
  });
});

describe("pedidos en vivo y alertas del admin (ADR 0060)", () => {
  const live = () => req("GET", "/v1/admin/live", { token: admin });
  const backdate = async (id: string, ms: number) => {
    const at = new Date(Date.now() - ms);
    await ctx.db.update(orders).set({ createdAt: at }).where(eq(orders.id, id));
    await ctx.db.update(orderEvents).set({ createdAt: at }).where(and(eq(orderEvents.orderId, id), eq(orderEvents.toStatus, "PLACED")));
  };

  it("es solo para el admin", async () => {
    expect((await req("GET", "/v1/admin/live", { token: owner })).statusCode).toBe(403);
  });

  it("un pedido sin ver a los 3 minutos es alerta, y deja de serlo cuando el comercio lo ve", async () => {
    const placed = (await placeOrder(pickupBody())).json();
    const id = placed.order.id as string;

    const fresh = (await live()).json();
    expect(fresh.waiting.find((w: { orderId: string }) => w.orderId === id)).toMatchObject({
      code: placed.order.code,
      merchant: { id: merchantId, phone: expect.any(String) },
      seenAt: null,
      alert: false,
    });
    expect(fresh.activeByStatus).toContainEqual({ status: "PLACED", count: expect.any(Number) });

    await backdate(id, 4 * 60 * 1000);
    const late = (await live()).json();
    expect(late.waiting[0]).toMatchObject({ orderId: id, alert: true });
    expect(late.alertCount).toBeGreaterThanOrEqual(1);

    expect((await req("POST", `/v1/merchants/${merchantId}/orders/ack`, { token: owner, payload: { orderIds: [id] } })).statusCode).toBe(200);
    const seen = (await live()).json().waiting.find((w: { orderId: string }) => w.orderId === id);
    expect(seen).toMatchObject({ alert: false, seenAt: expect.any(String) });

    // Aceptado, ya no espera al comercio.
    await req("POST", `/v1/merchants/${merchantId}/orders/${id}/transition`, { token: owner, payload: { to: "ACCEPTED" } });
    expect((await live()).json().waiting.some((w: { orderId: string }) => w.orderId === id)).toBe(false);
  });

  it("lista los reembolsos bloqueados y los webhooks con error o trabados", async () => {
    const placed = (await placeOrder(pickupBody())).json();
    const [payment] = await ctx.db
      .insert(payments)
      .values({ orderId: placed.order.id, merchantId, status: "REFUND_BLOCKED", amountMinor: 10_000, applicationFeeMinor: 300, idempotencyKey: `live-${placed.order.id}` })
      .returning();
    await ctx.db.insert(mpWebhookEvents).values([
      { requestId: `live-err-${payment!.id}`, topic: "payment", dataId: "111", error: "timeout de Mercado Pago", processedAt: new Date() },
      { requestId: `live-stuck-${payment!.id}`, topic: "payment", dataId: "222", createdAt: new Date(Date.now() - 10 * 60 * 1000) },
      { requestId: `live-ok-${payment!.id}`, topic: "payment", dataId: "333", processedAt: new Date() },
    ]);

    const board = (await live()).json();
    expect(board.blockedRefunds.find((b: { paymentId: string }) => b.paymentId === payment!.id)).toMatchObject({
      code: placed.order.code,
      status: "REFUND_BLOCKED",
      amountMinor: 10_000,
      lastError: null,
    });
    const ids = board.webhookErrors.map((w: { dataId: string }) => w.dataId);
    expect(ids).toEqual(expect.arrayContaining(["111", "222"]));
    expect(ids).not.toContain("333");
  });

  it("alerta por push al admin a los 3 minutos, solo si el comercio no lo vio (ADR 0060)", async () => {
    const pushes: Array<{ endpoint: string; title: string }> = [];
    const sender: PushSender = {
      send: async (s, payload) => {
        pushes.push({ endpoint: s.endpoint, title: payload.title });
        return { ok: true };
      },
    };
    // Vacía lo que hayan dejado tests anteriores.
    await processOutbox(ctx.db, null, new Date(Date.now() + 3_600_000), 1000);

    const endpoint = "https://push.example.com/admin-1";
    const subscription = { endpoint, keys: { p256dh: "p256dh-admin-key", auth: "auth-admin" } };
    expect((await req("POST", "/v1/admin/push-subscriptions", { token: owner, payload: subscription })).statusCode).toBe(403);
    expect((await req("POST", "/v1/admin/push-subscriptions", { token: admin, payload: subscription })).statusCode).toBe(204);

    const unseen = (await placeOrder(pickupBody())).json().order as { id: string; code: string };
    const seen = (await placeOrder(pickupBody())).json().order as { id: string; code: string };
    await req("POST", `/v1/merchants/${merchantId}/orders/ack`, { token: owner, payload: { orderIds: [seen.id] } });

    // Antes de los 3 minutos no sale nada al admin.
    await processOutbox(ctx.db, sender, new Date(), 1000);
    expect(pushes.filter((p) => p.endpoint === endpoint)).toEqual([]);

    await processOutbox(ctx.db, sender, new Date(Date.now() + 3 * 60 * 1000 + 1000), 1000);
    expect(pushes.filter((p) => p.endpoint === endpoint)).toEqual([{ endpoint, title: `Pedido sin ver · ${unseen.code}` }]);
    const [skipped] = await ctx.db
      .select()
      .from(notificationOutbox)
      .where(and(eq(notificationOutbox.orderId, seen.id), eq(notificationOutbox.kind, "ORDER_UNSEEN")));
    expect(skipped).toMatchObject({ status: "SKIPPED", audience: "ADMIN" });

    expect((await req("POST", "/v1/admin/push-subscriptions/test", { token: admin })).statusCode).toBe(202);
    await processOutbox(ctx.db, sender, new Date(), 1000);
    expect(pushes.filter((p) => p.endpoint === endpoint).map((p) => p.title)).toContain("Aviso de prueba");

    expect((await req("POST", "/v1/admin/push-subscriptions/remove", { token: admin, payload: { endpoint } })).statusCode).toBe(204);
    expect(await ctx.db.select().from(adminPushSubscriptions)).toEqual([]);
  });
});
