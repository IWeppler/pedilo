import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { courierLocations, courierPushTokens, deliveries, deliveryEvents, notificationOutbox } from "../src/db/schema";
import { expireOffers, getCourierEarnings, purgeStaleCourierLocations } from "../src/modules/deliveries/service";
import { type ExpoPushSender, processOutbox } from "../src/modules/notifications/service";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
/** Cliente registrado: solo así se puede pedir (ADR 0026). */
let buyer: string;
let admin: string;
let owner: string;
let c1: string; // repartidores aprobados y disponibles
let c2: string;
let pending: string; // registrado, sin aprobar
let merchantId: string;
let branchId: string;
let zoneId: string;
let cityId: string;
let productId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

let seq = 0;
const DROPOFF = "Belgrano 456";
const placeOrder = async (fulfillment: "DELIVERY" | "PICKUP" = "DELIVERY", extra: Body = {}) => {
  const res = await req("POST", "/v1/public/orders", {
    token: buyer,
    headers: { "idempotency-key": `delivery-${++seq}-${Date.now()}` },
    payload: {
      merchantSlug: "pizzeria-centro",
      branchId,
      fulfillmentType: fulfillment,
      ...(fulfillment === "DELIVERY" && { deliveryZoneId: zoneId, deliveryAddress: { line: DROPOFF, notes: "Timbre B" } }),
      items: [{ productId, modifiers: [], quantity: 2 }],
      ...extra,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json().order as { id: string; totalMinor: number };
};
const transition = (orderId: string, to: string, reason?: string) =>
  req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to, ...(reason && { reason }) } });
const requestCourier = (orderId: string, payload?: Body) =>
  req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/delivery`, { token: owner, ...(payload && { payload }) });
const orderStatus = async (orderId: string) => {
  for (const scope of ["active", "done"]) {
    const list = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=${scope}`, { token: owner })).json() as Array<{
      id: string;
      status: string;
      dispatch: { status: string } | null;
      statusReason: string | null;
    }>;
    const found = list.find((o) => o.id === orderId);
    if (found) return found;
  }
  throw new Error("pedido no encontrado");
};
const offers = (token: string) => req("GET", "/v1/courier/offers", { token });
const accept = (token: string, deliveryId: string) => req("POST", `/v1/courier/offers/${deliveryId}/accept`, { token });
const courierStatus = (
  token: string,
  deliveryId: string,
  to: string,
  eventId = `ev-${++seq}-${Date.now()}`,
  reason?: string,
  pin?: string,
) =>
  req("POST", `/v1/courier/deliveries/${deliveryId}/status`, {
    token,
    payload: { to, eventId, ...(reason && { reason }), ...(pin && { pin }) },
  });
/** El PIN lo ve el comercio (y el cliente); el repartidor no. */
const pinOf = async (deliveryId: string) => {
  const list = (await req("GET", `/v1/merchants/${merchantId}/deliveries`, { token: owner })).json() as Array<{ id: string; pin: string | null }>;
  return list.find((d) => d.id === deliveryId)!.pin!;
};

/** Pedido con envío aceptado y con la oferta publicada. Devuelve ids. */
const offeredOrder = async (payload?: Body) => {
  const order = await placeOrder();
  await transition(order.id, "ACCEPTED");
  const res = await requestCourier(order.id, payload);
  expect(res.statusCode).toBe(201);
  return { orderId: order.id, deliveryId: res.json().dispatch.id as string, totalMinor: order.totalMinor };
};

const registerCourier = (token: string, over: Body = {}) =>
  req("POST", "/v1/courier/profile", {
    token,
    payload: { displayName: "Juan", phone: "3491 555-000", vehicle: "MOTO", cityId, ...over },
  });

beforeAll(async () => {
  ctx = await createTestContext();
  buyer = await ctx.customerToken();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  [c1, c2, pending] = await Promise.all([ctx.tokenFor(), ctx.tokenFor(), ctx.tokenFor()]).then((u) => u.map((x) => x.token));

  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Pizzería Centro", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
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
});
afterAll(() => ctx.close());

describe("repartidores: registro y moderación", () => {
  it("se registra en revisión; sin aprobar no puede ponerse disponible", async () => {
    const res = await registerCourier(pending);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: "PENDING_REVIEW", available: false });
    expect((await registerCourier(pending)).statusCode).toBe(409);
    expect((await req("PATCH", "/v1/courier/me", { token: pending, payload: { available: true } })).statusCode).toBe(403);
    expect((await offers(pending)).statusCode).toBe(403);
  });

  it("el admin aprueba (o rechaza con motivo); aprobado se pone disponible", async () => {
    for (const token of [c1, c2]) {
      const id = (await registerCourier(token)).json().id;
      expect((await req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload: { status: "REJECTED" } })).statusCode).toBe(400);
      expect((await req("POST", `/v1/admin/couriers/${id}/review`, { token: owner, payload: { status: "APPROVED" } })).statusCode).toBe(403);
      const ok = await req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload: { status: "APPROVED" } });
      expect(ok.json().status).toBe("APPROVED");
      expect((await req("PATCH", "/v1/courier/me", { token, payload: { available: true } })).json().available).toBe(true);
    }
    const listed = (await req("GET", "/v1/admin/couriers?status=PENDING_REVIEW", { token: admin })).json();
    expect(listed).toHaveLength(1);
  });
});

describe("pedir repartidor y ofertas", () => {
  it("solo pedidos con envío, aceptados y antes de que salgan; uno por pedido", async () => {
    const pickup = await placeOrder("PICKUP");
    await transition(pickup.id, "ACCEPTED");
    expect((await requestCourier(pickup.id)).json().error.details.reason).toBe("NOT_DELIVERY");

    const order = await placeOrder();
    expect((await requestCourier(order.id)).json().error.details.reason).toBe("INVALID_STATUS");
    await transition(order.id, "ACCEPTED");
    const res = await requestCourier(order.id);
    expect(res.statusCode).toBe(201);
    expect(res.json().dispatch).toMatchObject({
      status: "OFFERED",
      courierFeeMinor: 150000, // sugerida: el envío que pagó el cliente
      cashToCollectMinor: order.totalMinor, // efectivo sin cobrar: lo cobra el repartidor
      pickup: { name: "Pizzería Centro", address: "San Martín 123", phone: "3491 111222" },
      dropoff: { area: "Barrio Norte", address: DROPOFF },
      // El comercio no ve el teléfono de quien recibe: lo ve el repartidor (ADR 0077).
      recipient: { name: "Ana", phone: null },
      packageDescription: "2 × Muzzarella",
    });
    expect((await requestCourier(order.id)).json().error.details.reason).toBe("DELIVERY_EXISTS");
  });

  it("la oferta no muestra la dirección ni el destinatario; respeta la tarifa mínima", async () => {
    const { deliveryId } = await offeredOrder();
    const list = (await offers(c1)).json() as Array<{ id: string }>;
    const mine = list.find((o) => o.id === deliveryId);
    expect(mine).toMatchObject({ dropoffArea: "Barrio Norte", courierFeeMinor: 150000 });
    expect(JSON.stringify(list)).not.toContain(DROPOFF);
    expect(JSON.stringify(list)).not.toContain("Ana");

    await req("PATCH", "/v1/courier/me", { token: c2, payload: { minFeeMinor: 200000 } });
    expect((await offers(c2)).json().map((o: { id: string }) => o.id)).not.toContain(deliveryId);
    await req("PATCH", "/v1/courier/me", { token: c2, payload: { minFeeMinor: 0, available: false } });
    expect((await offers(c2)).json()).toEqual([]);
    await req("PATCH", "/v1/courier/me", { token: c2, payload: { available: true } });
  });

  it("rechazar no penaliza: deja de verla; si el comercio sube la tarifa, la vuelve a ver", async () => {
    const { deliveryId } = await offeredOrder();
    expect((await req("POST", `/v1/courier/offers/${deliveryId}/decline`, { token: c1 })).statusCode).toBe(204);
    expect((await offers(c1)).json().map((o: { id: string }) => o.id)).not.toContain(deliveryId);
    const re = await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/reoffer`, { token: owner, payload: { feeMinor: 180000 } });
    expect(re.json()).toMatchObject({ status: "OFFERED", courierFeeMinor: 180000 });
    expect((await offers(c1)).json().map((o: { id: string }) => o.id)).toContain(deliveryId);
  });
});

describe("G2: aceptación atómica, estados y reconexión", () => {
  let orderId: string;
  let deliveryId: string;
  let winner: string;

  it("dos repartidores aceptan a la vez: gana uno solo", async () => {
    ({ orderId, deliveryId } = await offeredOrder());
    const [a, b] = await Promise.all([accept(c1, deliveryId), accept(c2, deliveryId)]);
    const codes = [a.statusCode, b.statusCode].sort();
    expect(codes).toEqual([200, 409]);
    const lost = a.statusCode === 409 ? a : b;
    expect(lost.json().error.details.reason).toBe("OFFER_TAKEN");
    winner = a.statusCode === 200 ? c1 : c2;
    const loser = winner === c1 ? c2 : c1;

    // El ganador ve el destino completo; el otro no lo ve ni lo puede tocar.
    const active = (await req("GET", "/v1/courier/deliveries", { token: winner })).json();
    expect(active[0]).toMatchObject({ id: deliveryId, status: "ASSIGNED", dropoff: { address: DROPOFF }, recipient: { name: "Ana" } });
    expect((await req("GET", "/v1/courier/deliveries", { token: loser })).json()).toEqual([]);
    expect((await courierStatus(loser, deliveryId, "PICKED_UP")).statusCode).toBe(404);
    expect((await offers(loser)).json().map((o: { id: string }) => o.id)).not.toContain(deliveryId);

    // El comercio ve quién lo lleva; el pedido no cambió de estado.
    expect(await orderStatus(orderId)).toMatchObject({ status: "PREPARING", dispatch: { status: "ASSIGNED", pickupReady: false } });
  });

  it("con repartidor asignado, el comercio no marca el envío a mano", async () => {
    expect((await transition(orderId, "READY")).statusCode).toBe(200); // listo sí
    // El repartidor ve que la comida ya está lista.
    expect(await orderStatus(orderId)).toMatchObject({ dispatch: { pickupReady: true } });
    expect((await transition(orderId, "PICKED_UP_BY_COURIER")).json().error.details.reason).toBe("DELIVERY_IN_PROGRESS");
  });

  it("retirado → el pedido sale; la misma acción repetida (reintento sin señal) no duplica", async () => {
    const eventId = `retry-${Date.now()}`;
    const first = await courierStatus(winner, deliveryId, "PICKED_UP", eventId);
    expect(first.json()).toMatchObject({ status: "PICKED_UP", pickedUpAt: expect.any(String) });
    const again = await courierStatus(winner, deliveryId, "PICKED_UP", eventId);
    expect(again.statusCode).toBe(200);
    const events = await ctx.db.select().from(deliveryEvents).where(eq(deliveryEvents.deliveryId, deliveryId));
    expect(events.filter((e) => e.toStatus === "PICKED_UP")).toHaveLength(1);
    expect((await orderStatus(orderId)).status).toBe("PICKED_UP_BY_COURIER");

    // Acción inválida en este estado.
    expect((await courierStatus(winner, deliveryId, "ARRIVING_PICKUP")).json().error.details.reason).toBe("INVALID_TRANSITION");
  });

  it("entregado → pedido entregado; queda en el historial del repartidor", async () => {
    expect((await courierStatus(winner, deliveryId, "DELIVERED", undefined, undefined, await pinOf(deliveryId))).json().status).toBe("DELIVERED");
    expect((await orderStatus(orderId)).status).toBe("DELIVERED");
    const couriers = (await req("GET", "/v1/admin/couriers", { token: admin })).json() as Array<{ activity: { deliveries: number } }>;
    expect(couriers.map((c) => c.activity).filter((a) => a.deliveries > 0)).toEqual([{ deliveries: 1, deliveries30d: 1, lastDeliveryAt: expect.any(String) }]);
    expect((await req("GET", "/v1/courier/deliveries", { token: winner })).json()).toEqual([]);
    const done = (await req("GET", "/v1/courier/deliveries?scope=done", { token: winner })).json();
    expect(done.map((d: { id: string }) => d.id)).toContain(deliveryId);
  });

  it("no se pudo entregar: exige motivo y el pedido queda fallido con ese motivo", async () => {
    const o = await offeredOrder();
    await accept(c1, o.deliveryId);
    await courierStatus(c1, o.deliveryId, "PICKED_UP");
    expect((await courierStatus(c1, o.deliveryId, "DELIVERY_FAILED")).statusCode).toBe(400);
    await courierStatus(c1, o.deliveryId, "DELIVERY_FAILED", undefined, "No atendía nadie");
    expect(await orderStatus(o.orderId)).toMatchObject({ status: "DELIVERY_FAILED", statusReason: "No atendía nadie" });
    // Incidencia (ADR 0067): el comercio recibe el aviso aunque no tenga el tablero abierto.
    const incident = (await ctx.db.select().from(notificationOutbox))
      .filter((n) => n.kind === "DELIVERY_INCIDENT" && n.orderId === o.orderId);
    expect(incident).toHaveLength(1);
    expect(incident[0]).toMatchObject({ audience: "MERCHANT", merchantId, status: "PENDING" });
    expect(incident[0]!.payload.title).toContain("No se pudo entregar");
    expect(incident[0]!.payload.body).toContain("No atendía nadie");
  });
});

describe("vencimiento, cancelaciones y reasignación", () => {
  it("la oferta vence por hora del servidor; el comercio la vuelve a ofertar", async () => {
    const { deliveryId } = await offeredOrder({ offerMinutes: 2 });
    expect(await expireOffers(ctx.db, new Date(Date.now() + 3 * 60_000))).toBeGreaterThanOrEqual(1);
    const res = await accept(c1, deliveryId);
    expect(res.json().error.details.reason).toBe("OFFER_EXPIRED");
    const re = await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/reoffer`, { token: owner, payload: { feeMinor: 200000 } });
    expect(re.json().status).toBe("OFFERED");
    expect((await accept(c1, deliveryId)).statusCode).toBe(200);
  });

  it("el repartidor cancela antes de retirar (con motivo): deja de ser suyo y se reasigna", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    await accept(c2, deliveryId);
    expect((await courierStatus(c2, deliveryId, "COURIER_CANCELLED")).statusCode).toBe(400);
    const res = await courierStatus(c2, deliveryId, "COURIER_CANCELLED", undefined, "Se me pinchó la rueda");
    expect(res.json()).toMatchObject({ status: "COURIER_CANCELLED", courier: null });
    expect((await req("GET", "/v1/courier/deliveries", { token: c2 })).json().map((d: { id: string }) => d.id)).not.toContain(deliveryId);
    expect((await orderStatus(orderId)).dispatch?.status).toBe("COURIER_CANCELLED");
    const incident = (await ctx.db.select().from(notificationOutbox))
      .filter((n) => n.kind === "DELIVERY_INCIDENT" && n.orderId === orderId);
    expect(incident).toHaveLength(1);
    expect(incident[0]).toMatchObject({ audience: "MERCHANT", merchantId, courierId: null });
    expect(incident[0]!.payload.title).toContain("dejó el envío");
    expect(incident[0]!.payload.body).toContain("Se me pinchó la rueda");

    await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/reoffer`, { token: owner, payload: { feeMinor: 160000 } });
    expect((await accept(c1, deliveryId)).json()).toMatchObject({ status: "ASSIGNED", courier: { name: "Juan" } });
  });

  it("el comercio no recibe incidencias por lo que hace él mismo", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    await accept(c1, deliveryId);
    const cancel = await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/cancel`, { token: owner, payload: { reason: "Lo llevo yo" } });
    expect(cancel.json().status).toBe("CANCELLED");
    const incident = (await ctx.db.select().from(notificationOutbox))
      .filter((n) => n.kind === "DELIVERY_INCIDENT" && n.orderId === orderId);
    expect(incident).toHaveLength(0);
  });

  it("cancelar el pedido cancela el reparto; con el paquete retirado el comercio no lo cancela", async () => {
    const a = await offeredOrder();
    await accept(c1, a.deliveryId);
    await transition(a.orderId, "CANCELLED", "Sin stock");
    const deliveries = (await req("GET", `/v1/merchants/${merchantId}/deliveries`, { token: owner })).json() as Array<{ id: string; status: string }>;
    expect(deliveries.find((d) => d.id === a.deliveryId)!.status).toBe("CANCELLED");
    expect((await req("GET", "/v1/courier/deliveries", { token: c1 })).json().map((d: { id: string }) => d.id)).not.toContain(a.deliveryId);

    const b = await offeredOrder();
    await accept(c1, b.deliveryId);
    await courierStatus(c1, b.deliveryId, "PICKED_UP");
    const cancel = await req("POST", `/v1/merchants/${merchantId}/deliveries/${b.deliveryId}/cancel`, { token: owner, payload: { reason: "Me arrepentí" } });
    expect(cancel.json().error.details.reason).toBe("ALREADY_PICKED_UP");
  });

  it("el comercio cancela la búsqueda y lo manda por su cuenta", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    await transition(orderId, "READY");
    expect((await transition(orderId, "PICKED_UP_BY_COURIER")).json().error.details.reason).toBe("DELIVERY_IN_PROGRESS");
    const res = await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/cancel`, { token: owner, payload: { reason: "Lo llevo yo" } });
    expect(res.json().status).toBe("CANCELLED");
    expect((await transition(orderId, "PICKED_UP_BY_COURIER")).statusCode).toBe(200);
  });
});

describe("PIN de entrega (ADR 0016)", () => {
  it("lo ven el cliente y el comercio, nunca el repartidor; sin el PIN correcto no se entrega", async () => {
    const placed = await req("POST", "/v1/public/orders", {
    token: buyer,
      headers: { "idempotency-key": `pin-${Date.now()}` },
      payload: {
        merchantSlug: "pizzeria-centro",
        branchId,
        fulfillmentType: "DELIVERY",
        deliveryZoneId: zoneId,
        deliveryAddress: { line: DROPOFF },
        items: [{ productId, modifiers: [], quantity: 1 }],
      },
    });
    const { order: o, trackingToken } = placed.json();
    await transition(o.id, "ACCEPTED");
    const deliveryId = (await requestCourier(o.id)).json().dispatch.id as string;
    const pin = await pinOf(deliveryId);
    expect(pin).toMatch(/^[0-9]{4}$/);

    const accepted = await accept(c1, deliveryId);
    expect(accepted.json()).toMatchObject({ pinRequired: true, pin: null });
    expect(JSON.stringify((await req("GET", "/v1/courier/deliveries", { token: c1 })).json())).not.toContain(`"pin":"${pin}"`);

    const tracked = (await req("GET", `/v1/public/orders/${o.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(tracked.tracking).toEqual({ status: "ASSIGNED", pin, courier: { name: "Juan", vehicle: "MOTO", rating: null, deliveries: expect.any(Number) }, courierLocation: null });
    // Ni su teléfono ni su nombre completo: solo el primer nombre, el vehículo y su reputación (ADR 0057).

    await courierStatus(c1, deliveryId, "PICKED_UP");
    expect((await courierStatus(c1, deliveryId, "DELIVERED")).statusCode).toBe(400); // falta el PIN
    const wrong = pin === "0000" ? "1111" : "0000";
    const bad = await courierStatus(c1, deliveryId, "DELIVERED", undefined, undefined, wrong);
    expect(bad.json().error.details).toEqual({ reason: "PIN_INVALID", attemptsLeft: 4 });

    const ok = await courierStatus(c1, deliveryId, "DELIVERED", undefined, undefined, pin);
    expect(ok.json().status).toBe("DELIVERED");
    const after = (await req("GET", `/v1/public/orders/${o.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(after).toMatchObject({ status: "DELIVERED", tracking: { pin: null } });
  });

  it("se bloquea a los 5 intentos y el comercio lo desbloquea", async () => {
    const { deliveryId } = await offeredOrder();
    const pin = await pinOf(deliveryId);
    const wrong = pin === "0000" ? "1111" : "0000";
    await accept(c2, deliveryId);
    await courierStatus(c2, deliveryId, "PICKED_UP");
    for (let i = 0; i < 4; i++) await courierStatus(c2, deliveryId, "DELIVERED", undefined, undefined, wrong);
    expect((await courierStatus(c2, deliveryId, "DELIVERED", undefined, undefined, wrong)).json().error.details.reason).toBe("PIN_LOCKED");
    // Bloqueado: ni con el correcto.
    expect((await courierStatus(c2, deliveryId, "DELIVERED", undefined, undefined, pin)).json().error.details.reason).toBe("PIN_LOCKED");

    const reset = await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/reset-pin`, { token: owner });
    expect(reset.json()).toMatchObject({ pinLocked: false });
    expect((await courierStatus(c2, deliveryId, "DELIVERED", undefined, undefined, pin)).json().status).toBe("DELIVERED");
  });

  it("sin PIN si el comercio no lo pide", async () => {
    const { deliveryId } = await offeredOrder({ requirePin: false });
    await accept(c1, deliveryId);
    await courierStatus(c1, deliveryId, "PICKED_UP");
    expect((await courierStatus(c1, deliveryId, "DELIVERED")).json()).toMatchObject({ status: "DELIVERED", pinRequired: false });
  });
});

describe("saldos comercio ↔ repartidor (ADR 0016)", () => {
  const courierIdOf = async (token: string) => (await req("GET", "/v1/courier/me", { token })).json().id as string;
  const account = async (courierId: string) =>
    (await req("GET", `/v1/merchants/${merchantId}/courier-balances/${courierId}`, { token: owner })).json();

  it("al entregar: el comercio le debe el pago y el repartidor le debe el efectivo cobrado", async () => {
    const c1Id = await courierIdOf(c1);
    const before = (await account(c1Id)).balanceMinor as number;

    const { deliveryId, totalMinor } = await offeredOrder({ feeMinor: 200000 });
    await accept(c1, deliveryId);
    await courierStatus(c1, deliveryId, "PICKED_UP");
    await courierStatus(c1, deliveryId, "DELIVERED", undefined, undefined, await pinOf(deliveryId));

    const after = await account(c1Id);
    expect(after.balanceMinor).toBe(before + 200000 - totalMinor);
    expect(after.entries.filter((e: { deliveryId: string }) => e.deliveryId === deliveryId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "DELIVERY_FEE", amountMinor: 200000 }),
        expect.objectContaining({ kind: "CASH_COLLECTED", amountMinor: -totalMinor }),
      ]),
    );
    const list = (await req("GET", `/v1/merchants/${merchantId}/courier-balances`, { token: owner })).json();
    expect(list.find((b: { courier: { id: string } }) => b.courier.id === c1Id).balanceMinor).toBe(after.balanceMinor);
  });

  it("el comercio registra pagos en los dos sentidos; el repartidor ve sus saldos", async () => {
    const c1Id = await courierIdOf(c1);
    const pay = (payload: Body, token = owner) =>
      req("POST", `/v1/merchants/${merchantId}/courier-balances/${c1Id}/payments`, { token, payload });
    const start = (await account(c1Id)).balanceMinor as number;

    const rendido = await pay({ direction: "FROM_COURIER", amountMinor: 500000, note: "Rindió la caja" });
    expect(rendido.statusCode).toBe(201);
    expect(rendido.json().balanceMinor).toBe(start + 500000);
    const pagado = await pay({ direction: "TO_COURIER", amountMinor: 100000 });
    expect(pagado.json().balanceMinor).toBe(start + 400000);
    expect(pagado.json().entries[0]).toMatchObject({ kind: "PAYMENT", amountMinor: -100000, description: "Pago al repartidor" });

    expect((await pay({ direction: "TO_COURIER", amountMinor: 100 }, c1)).statusCode).not.toBe(201);
    // Con un repartidor con el que nunca trabajó: 404.
    const pendingId = (await req("GET", "/v1/admin/couriers?status=PENDING_REVIEW", { token: admin })).json()[0].id;
    const never = await req("POST", `/v1/merchants/${merchantId}/courier-balances/${pendingId}/payments`, {
      token: owner,
      payload: { direction: "TO_COURIER", amountMinor: 100 },
    });
    expect(never.statusCode).toBe(404);

    const mine = (await req("GET", "/v1/courier/balances", { token: c1 })).json();
    expect(mine).toEqual([expect.objectContaining({ merchant: { id: merchantId, name: "Pizzería Centro" }, balanceMinor: start + 400000 })]);
  });

  it("ganancias por día, semana y mes, en la hora de su ciudad (ADR 0084)", async () => {
    const token = (await ctx.tokenFor()).token;
    const id = (await registerCourier(token)).json().id as string;
    await req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload: { status: "APPROVED" } });
    await req("PATCH", "/v1/courier/me", { token, payload: { available: true } });
    /** Entregado (o no) en ese momento. En Argentina son 3 horas menos que en UTC. */
    const finished = async (at: string, feeMinor: number, to = "DELIVERED") => {
      const { deliveryId } = await offeredOrder({ requirePin: false, feeMinor });
      expect((await accept(token, deliveryId)).statusCode).toBe(200);
      await courierStatus(token, deliveryId, "PICKED_UP");
      expect((await courierStatus(token, deliveryId, to, undefined, to === "DELIVERED" ? undefined : "No estaba")).statusCode).toBe(200);
      await ctx.db.execute(
        to === "DELIVERED"
          ? sql`update deliveries set delivered_at = ${at}::timestamptz where id = ${deliveryId}`
          : sql`update deliveries set updated_at = ${at}::timestamptz where id = ${deliveryId}`,
      );
    };
    await finished("2026-03-11T15:00:00Z", 100_000); // miércoles al mediodía
    await finished("2026-03-11T14:00:00Z", 90_000, "DELIVERY_FAILED"); // no suma plata
    await finished("2026-03-11T02:00:00Z", 20_000); // martes a las 23
    await finished("2026-03-09T02:00:00Z", 3_000); // domingo a las 23: semana pasada
    await finished("2026-03-01T02:00:00Z", 400); // 28 de febrero a las 23: ni este mes ni la semana pasada

    const { userId } = (await req("GET", "/v1/admin/couriers", { token: admin })).json().find((c: { id: string }) => c.id === id);
    expect(await getCourierEarnings(ctx.db, userId, new Date("2026-03-11T20:00:00Z"))).toEqual({
      today: { delivered: 1, failed: 1, earnedMinor: 100_000, tipsMinor: 0 },
      thisWeek: { delivered: 2, failed: 1, earnedMinor: 120_000, tipsMinor: 0 },
      lastWeek: { delivered: 1, failed: 0, earnedMinor: 3_000, tipsMinor: 0 },
      thisMonth: { delivered: 3, failed: 1, earnedMinor: 123_000, tipsMinor: 0 },
    });

    const res = await req("GET", "/v1/courier/earnings", { token });
    expect(res.statusCode).toBe(200);
    expect(res.json().today).toMatchObject({ delivered: 0, earnedMinor: 0 });
    expect((await req("GET", "/v1/courier/earnings", { token: buyer })).statusCode).toBe(404);
  });

  it("suspendido en medio de un envío: lo puede terminar y ver sus cuentas, pero no recibe ofertas (ADR 0084)", async () => {
    const token = (await ctx.tokenFor()).token;
    const id = (await registerCourier(token)).json().id as string;
    const review = (payload: Body) => req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload });
    await review({ status: "APPROVED" });
    await req("PATCH", "/v1/courier/me", { token, payload: { available: true } });
    const { deliveryId } = await offeredOrder({ requirePin: false });
    await accept(token, deliveryId);
    await review({ status: "SUSPENDED", reason: "Documentación vencida" });

    const active = await req("GET", "/v1/courier/deliveries", { token });
    expect(active.json()[0]).toMatchObject({ id: deliveryId, dropoff: { address: DROPOFF } });
    expect((await courierStatus(token, deliveryId, "PICKED_UP")).statusCode).toBe(200);
    // El cliente lo sigue viendo en el mapa hasta que llegue.
    expect((await req("PUT", "/v1/courier/location", { token, payload: { lat: -29.23, lng: -61.77 } })).statusCode).toBeLessThan(300);
    expect((await courierStatus(token, deliveryId, "DELIVERED")).statusCode).toBe(200);
    expect((await req("GET", "/v1/courier/balances", { token })).json()).toHaveLength(1);
    expect((await req("GET", "/v1/courier/earnings", { token })).json().today.delivered).toBe(1);
    expect((await offers(token)).statusCode).toBe(403);
  });

  it("append-only", async () => {
    await expect(ctx.db.execute(sql`update courier_merchant_entries set amount_minor = 1`)).rejects.toThrow();
  });
});

describe("seguimiento en vivo (ADR 0022)", () => {
  let c3: string;
  let c3Id: string;
  const share = (token: string, payload: Body) => req("PUT", "/v1/courier/location", { token, payload });
  const tracking = async (orderId: string, token: string) =>
    (await req("GET", `/v1/public/orders/${orderId}`, { headers: { "x-order-token": token } })).json().tracking as {
      status: string;
      courierLocation: { lat: number; lng: number; accuracyM: number | null; recordedAt: string } | null;
    };
  const merchantView = async (deliveryId: string) => {
    const list = (await req("GET", `/v1/merchants/${merchantId}/deliveries`, { token: owner })).json() as Array<{
      id: string;
      courierLocation: { lat: number; lng: number } | null;
    }>;
    return list.find((d) => d.id === deliveryId)!;
  };
  const stored = async () => ctx.db.select().from(courierLocations).where(eq(courierLocations.courierId, c3Id));

  /** Pedido con envío y su token de seguimiento, ya aceptado por c3. */
  const assignedToC3 = async () => {
    const placed = await req("POST", "/v1/public/orders", {
    token: buyer,
      headers: { "idempotency-key": `track-${++seq}-${Date.now()}` },
      payload: {
        merchantSlug: "pizzeria-centro",
        branchId,
        fulfillmentType: "DELIVERY",
        deliveryZoneId: zoneId,
        deliveryAddress: { line: DROPOFF },
        items: [{ productId, modifiers: [], quantity: 1 }],
      },
    });
    const { order, trackingToken } = placed.json();
    await transition(order.id, "ACCEPTED");
    const deliveryId = (await requestCourier(order.id, { requirePin: false })).json().dispatch.id as string;
    expect((await accept(c3, deliveryId)).statusCode).toBe(200);
    return { orderId: order.id as string, trackingToken: trackingToken as string, deliveryId };
  };

  beforeAll(async () => {
    c3 = (await ctx.tokenFor()).token;
    c3Id = (await registerCourier(c3, { displayName: "Lucía Gómez" })).json().id;
    await req("POST", `/v1/admin/couriers/${c3Id}/review`, { token: admin, payload: { status: "APPROVED" } });
    await req("PATCH", "/v1/courier/me", { token: c3, payload: { available: true } });
  });

  it("sin un reparto en curso no se guarda nada y la app deja de mandar", async () => {
    const res = await share(c3, { lat: -29.23, lng: -61.77 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sharing: false });
    expect(await stored()).toHaveLength(0);
    // Un perfil sin aprobar no comparte.
    expect((await share(pending, { lat: -29.23, lng: -61.77 })).statusCode).toBe(403);
    expect((await share(c3, { lat: -95, lng: 0 })).statusCode).toBe(400);
  });

  it("el comercio lo ve desde que acepta; el cliente recién con el pedido retirado; al entregar se borra", async () => {
    const { orderId, trackingToken, deliveryId } = await assignedToC3();

    expect((await share(c3, { lat: -29.231, lng: -61.771, accuracyM: 12.4 })).json()).toEqual({ sharing: true });
    expect((await merchantView(deliveryId)).courierLocation).toMatchObject({ lat: -29.231, lng: -61.771 });
    const listed = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=active`, { token: owner })).json() as Array<{
      id: string;
      dispatch: { courierLocation: unknown } | null;
    }>;
    expect(listed.find((o) => o.id === orderId)!.dispatch!.courierLocation).toMatchObject({ lat: -29.231 });
    // Va al comercio: el cliente todavía no ve dónde está.
    expect((await tracking(orderId, trackingToken)).courierLocation).toBeNull();
    // El repartidor no recibe ubicaciones en sus propios repartos.
    const own = (await req("GET", "/v1/courier/deliveries", { token: c3 })).json() as Array<{ id: string; courierLocation: unknown }>;
    expect(own.find((d) => d.id === deliveryId)!.courierLocation).toBeNull();

    await courierStatus(c3, deliveryId, "PICKED_UP");
    await share(c3, { lat: -29.235, lng: -61.775, accuracyM: 8 });
    const t = await tracking(orderId, trackingToken);
    expect(t.status).toBe("PICKED_UP");
    expect(t.courierLocation).toMatchObject({ lat: -29.235, lng: -61.775, accuracyM: 8 });

    // Un punto que llega tarde (más viejo que el guardado) no lo pisa; uno de hace más de 5 min se ignora.
    await share(c3, { lat: -29.1, lng: -61.1, ageMs: 60_000 });
    await share(c3, { lat: -29.2, lng: -61.2, ageMs: 6 * 60_000 });
    expect((await tracking(orderId, trackingToken)).courierLocation).toMatchObject({ lat: -29.235 });

    await courierStatus(c3, deliveryId, "DELIVERED");
    expect(await stored()).toHaveLength(0);
    expect((await tracking(orderId, trackingToken)).courierLocation).toBeNull();
    expect((await share(c3, { lat: -29.235, lng: -61.775 })).json()).toEqual({ sharing: false });
  });

  it("un punto viejo no se muestra y el barrido lo borra", async () => {
    const { orderId, trackingToken, deliveryId } = await assignedToC3();
    await courierStatus(c3, deliveryId, "PICKED_UP");
    await share(c3, { lat: -29.24, lng: -61.78 });
    await ctx.db.execute(sql`update courier_locations set recorded_at = now() - interval '11 minutes' where courier_id = ${c3Id}`);
    expect((await tracking(orderId, trackingToken)).courierLocation).toBeNull();
    expect((await merchantView(deliveryId)).courierLocation).toBeNull();
    expect(await purgeStaleCourierLocations(ctx.db)).toBeGreaterThanOrEqual(1);
    expect(await stored()).toHaveLength(0);

    // Si vuelve a mandar, se ve de nuevo.
    await share(c3, { lat: -29.25, lng: -61.79 });
    expect((await tracking(orderId, trackingToken)).courierLocation).toMatchObject({ lat: -29.25 });
    await courierStatus(c3, deliveryId, "DELIVERED");
    expect(await stored()).toHaveLength(0);
  });
});

describe("punto exacto de entrega (ADR 0023)", () => {
  const order = (location: { lat: number; lng: number } | null) =>
    req("POST", "/v1/public/orders", {
    token: buyer,
      headers: { "idempotency-key": `pin-map-${++seq}-${Date.now()}` },
      payload: {
        merchantSlug: "pizzeria-centro",
        branchId,
        fulfillmentType: "DELIVERY",
        deliveryZoneId: zoneId,
        deliveryAddress: { line: DROPOFF, ...(location && { location }) },
        items: [{ productId, modifiers: [], quantity: 1 }],
      },
    });

  it("se guarda en el pedido y llega al repartidor recién al aceptar", async () => {
    // La sucursal en Tostado: un pin en Rosario (~300 km) se rechaza.
    await req("PATCH", `/v1/merchants/${merchantId}/branches/${branchId}`, { token: owner, payload: { lat: -29.232, lng: -61.769 } });
    const far = await order({ lat: -32.95, lng: -60.66 });
    expect(far.statusCode).toBe(400);
    expect(far.json().error.details).toMatchObject({ field: "deliveryAddress.location" });

    const placed = await order({ lat: -29.2401, lng: -61.7755 });
    expect(placed.statusCode).toBe(201);
    const { order: o, trackingToken } = placed.json();
    expect(o.delivery.location).toEqual({ lat: -29.2401, lng: -61.7755 });
    const tracked = (await req("GET", `/v1/public/orders/${o.id}`, { headers: { "x-order-token": trackingToken } })).json();
    expect(tracked.delivery.location).toEqual({ lat: -29.2401, lng: -61.7755 });

    await transition(o.id, "ACCEPTED");
    const deliveryId = (await requestCourier(o.id)).json().dispatch.id as string;
    const offer = ((await offers(c2)).json() as Array<Record<string, unknown>>).find((x) => x.id === deliveryId)!;
    expect(JSON.stringify(offer)).not.toContain("-29.2401");
    expect((await accept(c2, deliveryId)).json().dropoff.location).toEqual({ lat: -29.2401, lng: -61.7755 });

    // Sin pin, todo sigue igual.
    const plain = (await order(null)).json().order;
    expect(plain.delivery.location).toBeNull();
    await req("PATCH", `/v1/merchants/${merchantId}/branches/${branchId}`, { token: owner, payload: { lat: null, lng: null } });
  });
});

describe("cómo llegar (ADR 0082)", () => {
  it("el repartidor recibe la ciudad y el punto del comercio, para no ir a otra «San Martín 123»", async () => {
    const branch = (payload: Body) => req("PATCH", `/v1/merchants/${merchantId}/branches/${branchId}`, { token: owner, payload });
    const { deliveryId } = await offeredOrder();
    expect((await accept(c2, deliveryId)).json()).toMatchObject({ city: "Tostado, Santa Fe", pickup: { address: "San Martín 123", location: null } });

    await branch({ lat: -29.232, lng: -61.769 });
    const mine = (await req("GET", "/v1/courier/deliveries", { token: c2 })).json() as Array<{ id: string; pickup: unknown }>;
    expect(mine.find((d) => d.id === deliveryId)!.pickup).toMatchObject({ location: { lat: -29.232, lng: -61.769 } });
    await branch({ lat: null, lng: null });
    expect((await courierStatus(c2, deliveryId, "COURIER_CANCELLED", undefined, "Prueba")).statusCode).toBe(200);
  });
});

describe("avisos de ofertas a los repartidores (ADR 0025)", () => {
  const T1 = "ExponentPushToken[courier-uno]";
  const T2 = "ExponentPushToken[courier-dos]";
  let id1: string;
  let id2: string;
  let idPending: string;
  const offerRows = (deliveryId: string) =>
    ctx.db
      .select()
      .from(notificationOutbox)
      .where(and(eq(notificationOutbox.kind, "DELIVERY_OFFERED"), sql`${notificationOutbox.payload}->>'tag' = ${`offer-${deliveryId}`}`));
  const sent: string[] = [];
  const sender: ExpoPushSender = {
    send: async (token, payload) => {
      sent.push(`${token}|${payload.title}`);
      return token === T2 ? { ok: false, gone: true, error: "DeviceNotRegistered" } : { ok: true };
    },
  };
  const drain = (now = new Date()) => processOutbox(ctx.db, null, now, 1000, sender);
  const pushToken = (token: string, expoToken: string, remove = false) =>
    req("POST", `/v1/courier/push-token${remove ? "/remove" : ""}`, { token, payload: { expoToken } });

  beforeAll(async () => {
    const ids = await Promise.all([c1, c2, pending].map(async (t) => (await req("GET", "/v1/courier/me", { token: t })).json().id as string));
    [id1, id2, idPending] = ids as [string, string, string];
    // Lo que dejaron los tests anteriores sale antes de registrar celulares.
    await processOutbox(ctx.db, null, new Date(Date.now() + 3_600_000), 1000, null);
  });

  it("registrar el celular: valida el token, es idempotente y necesita perfil", async () => {
    expect((await pushToken(c1, "basura")).statusCode).toBe(400);
    expect((await pushToken(c1, T1)).statusCode).toBe(204);
    expect((await pushToken(c1, T1)).statusCode).toBe(204);
    expect((await pushToken((await ctx.tokenFor()).token, T1)).statusCode).toBe(404);
    // Otro repartidor entra en el mismo celular: el token pasa a ser suyo, y después vuelve.
    await pushToken(c2, T1);
    expect((await ctx.db.select().from(courierPushTokens).where(eq(courierPushTokens.expoToken, T1)))[0]!.courierId).toBe(id2);
    await pushToken(c1, T1);
    await pushToken(c2, T2);
    expect(await ctx.db.select().from(courierPushTokens).where(eq(courierPushTokens.expoToken, T1))).toMatchObject([{ courierId: id1 }]);
  });

  it("la oferta avisa a quienes pueden tomarla, sin la dirección; vence con la oferta", async () => {
    const { deliveryId } = await offeredOrder();
    const rows = await offerRows(deliveryId);
    const to = rows.map((r) => r.courierId);
    expect(to).toEqual(expect.arrayContaining([id1, id2]));
    expect(to).not.toContain(idPending);
    expect(rows[0]!.payload).toMatchObject({ title: "Envío por $ 1.500", url: "/", channelId: "offers", expiresAt: expect.any(String) });
    expect(rows[0]!.payload.body).toContain("Barrio Norte");
    expect(JSON.stringify(rows[0]!.payload)).not.toContain(DROPOFF);
    expect(JSON.stringify(rows[0]!.payload)).not.toContain("Ana");

    // Llega al celular de cada uno; un celular dado de baja se borra.
    sent.length = 0;
    await drain();
    expect(sent).toEqual(expect.arrayContaining([`${T1}|Envío por $ 1.500`, `${T2}|Envío por $ 1.500`]));
    const after = await offerRows(deliveryId);
    expect(after.find((r) => r.courierId === id1)).toMatchObject({ status: "SENT", deliveredCount: 1 });
    expect(after.find((r) => r.courierId === id2)).toMatchObject({ status: "SKIPPED" });
    expect(await ctx.db.select().from(courierPushTokens).where(eq(courierPushTokens.expoToken, T2))).toHaveLength(0);
  });

  it("con mínimo más alto o rechazada no avisa; si el comercio sube el pago, sí", async () => {
    await req("PATCH", "/v1/courier/me", { token: c2, payload: { minFeeMinor: 200_000 } });
    const { deliveryId } = await offeredOrder();
    expect((await offerRows(deliveryId)).map((r) => r.courierId)).not.toContain(id2);
    await req("POST", `/v1/courier/offers/${deliveryId}/decline`, { token: c1 });
    await req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/reoffer`, { token: owner, payload: { feeMinor: 250_000 } });
    const rows = await offerRows(deliveryId);
    // El aviso anterior que no salió se descarta; el nuevo va a los dos (c1 la vuelve a ver).
    expect(rows.filter((r) => r.status === "PENDING").map((r) => r.courierId)).toEqual(expect.arrayContaining([id1, id2]));
    expect(rows.filter((r) => r.status === "PENDING").every((r) => r.payload.title === "Envío por $ 2.500")).toBe(true);
    expect(rows.some((r) => r.status === "SKIPPED" && r.lastError === "La oferta cambió")).toBe(true);
    await req("PATCH", "/v1/courier/me", { token: c2, payload: { minFeeMinor: 0 } });
    await drain();
  });

  it("tomada o vencida antes de mandarse, no se manda", async () => {
    const taken = await offeredOrder();
    expect((await accept(c1, taken.deliveryId)).statusCode).toBe(200);
    expect((await offerRows(taken.deliveryId)).every((r) => r.status === "SKIPPED" && r.lastError === "La oferta ya no está abierta")).toBe(true);

    const late = await offeredOrder({ offerMinutes: 2 });
    sent.length = 0;
    await drain(new Date(Date.now() + 3 * 60_000));
    expect(sent).toEqual([]);
    expect((await offerRows(late.deliveryId)).every((r) => r.status === "SKIPPED" && r.lastError === "Venció antes de mandarse")).toBe(true);
  });

  it("al cerrar sesión el celular deja de recibir avisos", async () => {
    expect((await pushToken(c1, T1, true)).statusCode).toBe(204);
    expect((await pushToken(c1, T1, true)).statusCode).toBe(204);
    const { deliveryId } = await offeredOrder();
    sent.length = 0;
    await drain();
    expect(sent).toEqual([]);
    expect((await offerRows(deliveryId)).find((r) => r.courierId === id1)).toMatchObject({
      status: "SKIPPED",
      lastError: "El repartidor no registró su celular",
    });
  });
});

describe("calificaciones del reparto (ADR 0044)", () => {
  const body = (stars: number, comment?: string) => ({ stars, ...(comment && { comment }) });
  const byCustomer = (orderId: string, payload: Body, token = buyer) =>
    req("POST", `/v1/customer/orders/${orderId}/courier-rating`, { token, payload });
  const byMerchant = (deliveryId: string, payload: Body, token = owner) =>
    req("POST", `/v1/merchants/${merchantId}/deliveries/${deliveryId}/courier-rating`, { token, payload });
  const pickup = (deliveryId: string, payload: Body, token = c1) =>
    req("POST", `/v1/courier/deliveries/${deliveryId}/pickup-rating`, { token, payload });
  /** Pedido llevado por c1 hasta `until` (sin PIN). */
  const carried = async (until: "ASSIGNED" | "PICKED_UP" | "DELIVERED" | "DELIVERY_FAILED") => {
    const o = await offeredOrder({ requirePin: false });
    await accept(c1, o.deliveryId);
    if (until !== "ASSIGNED") await courierStatus(c1, o.deliveryId, "PICKED_UP");
    if (until === "DELIVERED") await courierStatus(c1, o.deliveryId, "DELIVERED");
    if (until === "DELIVERY_FAILED") await courierStatus(c1, o.deliveryId, "DELIVERY_FAILED", undefined, "No atendía nadie");
    return o;
  };

  it("el cliente califica al repartidor una vez, con el pedido entregado; sin repartidor no se puede", async () => {
    const assigned = await carried("ASSIGNED");
    expect((await byCustomer(assigned.orderId, body(5))).json().error.details.reason).toBe("ORDER_NOT_COMPLETED");

    const o = await carried("DELIVERED");
    const before = (await req("GET", "/v1/customer/orders", { token: buyer })).json().find((x: { id: string }) => x.id === o.orderId);
    expect(before).toMatchObject({ courierRating: null, courierRatableUntil: expect.any(String) });

    expect((await byCustomer(o.orderId, body(5), await ctx.customerToken())).statusCode).toBe(404);
    const ok = await byCustomer(o.orderId, body(5, "Muy amable"));
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({ deliveryId: o.deliveryId, stars: 5 });
    expect((await byCustomer(o.orderId, body(4))).json().error.details.reason).toBe("RATING_EXISTS");
    const after = (await req("GET", "/v1/customer/orders", { token: buyer })).json().find((x: { id: string }) => x.id === o.orderId);
    expect(after).toMatchObject({ courierRating: 5, courierRatableUntil: null });

    // Retiro en el local: no hubo repartidor.
    const own = await placeOrder("PICKUP");
    for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) await transition(own.id, to);
    expect((await byCustomer(own.id, body(5))).json().error.details.reason).toBe("NO_COURIER");
  });

  it("el comercio califica al repartidor (también si no se pudo entregar) y lo ve en el tablero", async () => {
    const assigned = await carried("ASSIGNED");
    expect((await byMerchant(assigned.deliveryId, body(3))).json().error.details.reason).toBe("DELIVERY_NOT_COMPLETED");

    const failed = await carried("DELIVERY_FAILED");
    expect((await byMerchant(failed.deliveryId, body(2), await ctx.customerToken())).statusCode).not.toBe(201);
    expect((await byMerchant(failed.deliveryId, body(2, "No avisó"))).statusCode).toBe(201);

    const o = await carried("DELIVERED");
    const done = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=done`, { token: owner })).json() as Array<{
      id: string;
      courierRating: { stars: number | null; ratableUntil: string | null } | null;
    }>;
    expect(done.find((x) => x.id === o.orderId)!.courierRating).toMatchObject({ stars: null, ratableUntil: expect.any(String) });
    await byMerchant(o.deliveryId, body(4));
    const again = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=done`, { token: owner })).json() as typeof done;
    expect(again.find((x) => x.id === o.orderId)!.courierRating).toEqual({ stars: 4, ratableUntil: null });
    expect(again.find((x) => x.id === failed.orderId)!.courierRating).toEqual({ stars: 2, ratableUntil: null });
  });

  it("el repartidor califica el retiro desde que lo retiró; solo los suyos", async () => {
    const assigned = await carried("ASSIGNED");
    expect((await pickup(assigned.deliveryId, body(5))).json().error.details.reason).toBe("DELIVERY_NOT_COMPLETED");

    const o = await carried("PICKED_UP");
    expect((await pickup(o.deliveryId, body(5), c2)).statusCode).toBe(404);
    expect((await pickup(o.deliveryId, body(2, "Tardaron 20 minutos en tenerlo listo"))).statusCode).toBe(201);
    const mine = (await req("GET", "/v1/courier/deliveries", { token: c1 })).json() as Array<{ id: string; pickupRating: unknown }>;
    expect(mine.find((d) => d.id === o.deliveryId)!.pickupRating).toEqual({ stars: 2, ratableUntil: null });
  });

  it("promedios: el comercio y el repartidor los ven sin saber quién, recién con 5; el admin ve todo", async () => {
    // Con pocas, nadie ve el promedio ni los comentarios.
    const few = (await req("GET", `/v1/merchants/${merchantId}/ratings`, { token: owner })).json().pickup;
    expect(few).toMatchObject({ count: 1, summary: null, comments: [] });

    for (let i = 0; i < 4; i++) {
      const o = await carried("DELIVERED");
      await pickup(o.deliveryId, body(5));
      await byMerchant(o.deliveryId, body(5));
    }
    const merchant = (await req("GET", `/v1/merchants/${merchantId}/ratings`, { token: owner })).json().pickup;
    expect(merchant).toMatchObject({ count: 5, summary: { average: 4.4, count: 5 } });
    expect(merchant.comments).toEqual([{ stars: 2, comment: "Tardaron 20 minutos en tenerlo listo", createdAt: expect.any(String) }]);

    // c1: 1 del cliente (5) + 2 + 4 + 4×5 del comercio = 7 → promedio 4.4.
    const courier = (await req("GET", "/v1/courier/ratings", { token: c1 })).json();
    expect(courier.summary).toMatchObject({ average: 4.4, count: 7 });
    expect(JSON.stringify(courier)).not.toContain("reference");

    const listed = (await req("GET", "/v1/admin/couriers", { token: admin })).json() as Array<{ rating: { summary: { count: number } | null; recent: Array<{ kind: string; reference: string }> } }>;
    const top = listed.find((c) => c.rating.summary?.count === 7)!;
    expect(top.rating.recent.map((r) => r.kind)).toEqual(expect.arrayContaining(["COURIER_BY_CUSTOMER", "COURIER_BY_MERCHANT"]));
    expect(top.rating.recent[0]!.reference).toEqual(expect.any(String));
  });
});

describe("repartidores del comercio: 90 s de prioridad (ADR 0052)", () => {
  let c1Id: string;
  let c2Id: string;
  const team = () => req("GET", `/v1/merchants/${merchantId}/couriers`, { token: owner });
  const offerIds = async (token: string) => ((await offers(token)).json() as Array<{ id: string }>).map((o) => o.id);
  const merchantDelivery = async (deliveryId: string) =>
    ((await req("GET", `/v1/merchants/${merchantId}/deliveries`, { token: owner })).json() as Array<{ id: string; priorityUntil: string | null }>).find(
      (d) => d.id === deliveryId,
    )!;
  const pushTo = async (courierId: string, orderId: string) =>
    (await ctx.db.select().from(notificationOutbox)).filter((n) => n.courierId === courierId && n.orderId === orderId && n.status === "PENDING");

  beforeAll(async () => {
    c1Id = (await req("PATCH", "/v1/courier/me", { token: c1, payload: { phone: "3491 400-111", available: true } })).json().id;
    c2Id = (await req("PATCH", "/v1/courier/me", { token: c2, payload: { phone: "3491 400-222", available: true } })).json().id;
  });

  it("el dueño suma a su repartidor por teléfono; el repartidor ve que es del equipo", async () => {
    const stranger = (await ctx.tokenFor()).token;
    expect((await req("POST", `/v1/merchants/${merchantId}/couriers`, { token: stranger, payload: { phone: "3491 400-111" } })).statusCode).toBe(404);
    expect((await req("POST", `/v1/merchants/${merchantId}/couriers`, { token: owner, payload: { phone: "3491 999-999" } })).statusCode).toBe(404);

    // Con otro formato (+54 9) también lo encuentra.
    const added = await req("POST", `/v1/merchants/${merchantId}/couriers`, { token: owner, payload: { phone: "+54 9 3491 400111" } });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toEqual([expect.objectContaining({ id: c1Id, available: true })]);
    // Repetido no duplica.
    expect((await req("POST", `/v1/merchants/${merchantId}/couriers`, { token: owner, payload: { phone: "3491 400-111" } })).json()).toHaveLength(1);
    expect((await req("GET", "/v1/courier/me", { token: c1 })).json().teams).toEqual([{ merchantId, name: "Pizzería Centro" }]);
    expect((await req("GET", "/v1/courier/me", { token: c2 })).json().teams).toEqual([]);
  });

  it("durante la prioridad solo la ve el equipo; al resto le avisa después", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    const until = (await merchantDelivery(deliveryId)).priorityUntil;
    expect(until).not.toBeNull();
    const ms = new Date(until!).getTime() - Date.now();
    expect(ms).toBeGreaterThan(80_000);
    expect(ms).toBeLessThanOrEqual(90_000);

    const mine = ((await offers(c1)).json() as Array<{ id: string; priority: boolean }>).find((o) => o.id === deliveryId);
    expect(mine?.priority).toBe(true);
    expect(await offerIds(c2)).not.toContain(deliveryId);
    const early = await accept(c2, deliveryId);
    expect(early.statusCode).toBe(409);
    expect(early.json().error.details.reason).toBe("OFFER_RESERVED");

    // Aviso: al equipo ya; al resto, cuando termina la prioridad.
    const [toC1] = await pushTo(c1Id, orderId);
    const [toC2] = await pushTo(c2Id, orderId);
    expect(toC1!.payload).toMatchObject({ title: expect.stringContaining("Para vos primero") });
    expect(toC1!.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(toC2!.nextAttemptAt.toISOString()).toBe(until);

    // Pasada la ventana, la ve cualquiera (y sin la marca de prioridad).
    await ctx.db.update(deliveries).set({ priorityUntil: new Date(Date.now() - 1000) }).where(eq(deliveries.id, deliveryId));
    expect(await offerIds(c2)).toContain(deliveryId);
    expect(((await offers(c1)).json() as Array<{ id: string; priority: boolean }>).find((o) => o.id === deliveryId)?.priority).toBe(false);
    expect((await accept(c2, deliveryId)).statusCode).toBe(200);
  });

  it("si el equipo la rechaza, se abre a todos sin esperar", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    expect(await offerIds(c2)).not.toContain(deliveryId);
    expect((await req("POST", `/v1/courier/offers/${deliveryId}/decline`, { token: c1 })).statusCode).toBe(204);
    expect(await offerIds(c2)).toContain(deliveryId);
    const [toC2] = await pushTo(c2Id, orderId);
    expect(toC2!.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect((await accept(c2, deliveryId)).statusCode).toBe(200);
  });

  it("el repartidor del equipo la toma en la ventana; sacado del equipo, ya no tiene prioridad", async () => {
    const first = await offeredOrder();
    expect((await accept(c1, first.deliveryId)).statusCode).toBe(200);

    expect((await req("DELETE", `/v1/merchants/${merchantId}/couriers/${c1Id}`, { token: c2 })).statusCode).toBe(404);
    expect((await req("DELETE", `/v1/merchants/${merchantId}/couriers/${c1Id}`, { token: owner })).json()).toEqual([]);
    expect((await team()).json()).toEqual([]);
    const second = await offeredOrder();
    expect((await merchantDelivery(second.deliveryId)).priorityUntil).toBeNull();
    expect(await offerIds(c2)).toContain(second.deliveryId);
  });
});

describe("avisos push al cliente y al repartidor (ADR 0054)", () => {
  type Row = typeof notificationOutbox.$inferSelect;
  const outbox = async (filter: (n: Row) => boolean) => (await ctx.db.select().from(notificationOutbox)).filter(filter);
  const toCustomer = (orderId: string) => (n: Row) => n.audience === "CUSTOMER" && n.orderId === orderId && n.kind === "ORDER_STATUS";
  const titles = (rows: Row[]) => rows.map((r) => r.payload.title);
  const pendingTitles = async (orderId: string) => titles(await outbox((n) => toCustomer(orderId)(n) && n.status === "PENDING"));
  let c2Id: string;

  beforeAll(async () => {
    c2Id = (await req("GET", "/v1/courier/me", { token: c2 })).json().id;
  });

  it("el cliente se entera de cada paso; un aviso nuevo reemplaza al que no salió", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    expect(await pendingTitles(orderId)).toEqual(["Pizzería Centro aceptó tu pedido"]);
    expect((await accept(c2, deliveryId)).statusCode).toBe(200);

    // El comercio marca listo: al cliente no le cambia nada; al repartidor, que ya puede pasar.
    expect((await transition(orderId, "READY")).statusCode).toBe(200);
    const ready = await outbox((n) => n.courierId === c2Id && n.orderId === orderId && n.kind === "DELIVERY_UPDATE");
    expect(ready).toEqual([expect.objectContaining({ status: "PENDING", payload: expect.objectContaining({ title: expect.stringContaining("Listo para retirar"), url: "/active", channelId: "deliveries" }) })]);
    expect(await pendingTitles(orderId)).toEqual(["Pizzería Centro aceptó tu pedido"]);

    await courierStatus(c2, deliveryId, "PICKED_UP");
    expect(await pendingTitles(orderId)).toEqual(["Tu pedido va en camino"]);
    await courierStatus(c2, deliveryId, "ARRIVING_DROPOFF");
    expect(await pendingTitles(orderId)).toEqual(["Tu repartidor está llegando"]);
    await courierStatus(c2, deliveryId, "DELIVERED", undefined, undefined, await pinOf(deliveryId));
    expect(await pendingTitles(orderId)).toEqual(["¡Llegó tu pedido!"]);
    // Todos con el mismo tag, para que el celular muestre solo el último.
    const all = await outbox(toCustomer(orderId));
    expect(new Set(all.map((r) => r.payload.tag))).toEqual(new Set([`order-${orderId}`]));
    expect(all.every((r) => r.payload.url === `/order/${orderId}`)).toBe(true);
  });

  it("si cancelan un envío que ya tomó, al repartidor le avisa que no lo retire; al cliente, que se canceló", async () => {
    const { orderId, deliveryId } = await offeredOrder();
    await accept(c2, deliveryId);
    expect((await transition(orderId, "CANCELLED", "Nos quedamos sin muzzarella")).statusCode).toBe(200);
    const toCourier = await outbox((n) => n.courierId === c2Id && n.orderId === orderId && n.kind === "DELIVERY_UPDATE");
    expect(toCourier[0]!.payload).toMatchObject({ title: expect.stringContaining("Se canceló el envío"), body: expect.stringContaining("no lo retires") });
    expect(await pendingTitles(orderId)).toEqual(["Pizzería Centro canceló tu pedido"]);
    expect((await outbox(toCustomer(orderId))).at(-1)!.payload.body).toContain("Nos quedamos sin muzzarella");
  });

  it("si el cliente cancela, no se le avisa a él", async () => {
    const placed = await req("POST", "/v1/public/orders", {
      token: buyer,
      headers: { "idempotency-key": `own-cancel-${Date.now()}` },
      payload: {
        merchantSlug: "pizzeria-centro",
        branchId,
        fulfillmentType: "PICKUP",
        items: [{ productId, modifiers: [], quantity: 1 }],
      },
    });
    const { order, trackingToken } = placed.json() as { order: { id: string }; trackingToken: string };
    const cancel = await req("POST", `/v1/public/orders/${order.id}/cancel`, {
      headers: { "x-order-token": trackingToken },
      payload: { reason: "Me equivoqué" },
    });
    expect(cancel.json()).toMatchObject({ status: "CANCELLED" });
    expect(await outbox(toCustomer(order.id))).toEqual([]);
  });

  it("el comercio registra un pago: el repartidor recibe el aviso", async () => {
    const res = await req("POST", `/v1/merchants/${merchantId}/courier-balances/${c2Id}/payments`, {
      token: owner,
      payload: { direction: "TO_COURIER", amountMinor: 250_000 },
    });
    expect(res.statusCode).toBe(201);
    const paid = await outbox((n) => n.courierId === c2Id && n.kind === "DELIVERY_UPDATE" && n.orderId === null);
    expect(paid.at(-1)!.payload).toMatchObject({ title: expect.stringMatching(/^Pizzería Centro te pagó \$ ?2\.500/), url: "/profile" });
  });
});

describe("pedir para otra persona", () => {
  it("el repartidor asignado recibe el contacto del destinatario; las ofertas lo ocultan", async () => {
    const recipient = { name: "Lucía Ruiz", phone: "3491 444-222" };
    const order = await placeOrder("DELIVERY", { recipient });
    await transition(order.id, "ACCEPTED");
    const dispatch = await requestCourier(order.id);
    expect(dispatch.statusCode).toBe(201);
    // Con repartidor de Voyya el comercio no ve teléfonos (ADR 0077): llama el repartidor.
    expect(dispatch.json()).toMatchObject({ customer: { name: "Ana", phone: null }, recipient: { name: recipient.name, phone: null },
      dispatch: { recipient: { name: recipient.name, phone: null } } });
    const { token } = await ctx.tokenFor();
    const registered = await registerCourier(token);
    expect(registered.statusCode).toBe(201);
    expect((await req("POST", `/v1/admin/couriers/${registered.json().id}/review`, {
      token: admin, payload: { status: "APPROVED" },
    })).statusCode).toBe(200);
    await req("PATCH", "/v1/courier/me", { token, payload: { available: true } });
    const available = await offers(token);
    expect(available.json().some((offer: { id: string }) => offer.id === dispatch.json().dispatch.id)).toBe(true);
    expect(available.body).not.toContain(recipient.name);
    expect(available.body).not.toContain(recipient.phone);
    const assigned = await accept(token, dispatch.json().dispatch.id);
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json().recipient).toEqual(recipient);
    const active = await req("GET", "/v1/courier/deliveries", { token });
    expect(active.json()).toEqual([expect.objectContaining({ recipient })]);
  });
});

describe("quién reparte (ADR 0101)", () => {
  const setCouriers = (couriers: string, token = owner) =>
    req("PUT", `/v1/merchants/${merchantId}/delivery-couriers`, { token, payload: { couriers } });

  it("lo elige solo el dueño y vuelve en el comercio", async () => {
    // Alguien de afuera no sabe ni que el comercio existe.
    expect((await setCouriers("VOYYA", c1)).statusCode).toBe(404);
    expect((await setCouriers("NADIE")).statusCode).toBe(400);
    const res = await setCouriers("VOYYA");
    expect(res.statusCode).toBe(200);
    expect(res.json().deliveryCouriers).toBe("VOYYA");
  });

  it("con los de Voyya, marcar listo un envío pide repartidor solo; sin duplicar el que ya hay", async () => {
    await setCouriers("VOYYA");
    const order = await placeOrder();
    await transition(order.id, "ACCEPTED");
    expect((await transition(order.id, "READY")).statusCode).toBe(200);
    expect((await orderStatus(order.id)).dispatch).toMatchObject({ status: "OFFERED" });

    const asked = await offeredOrder();
    expect((await transition(asked.orderId, "READY")).statusCode).toBe(200);

    const pickup = await placeOrder("PICKUP");
    await transition(pickup.id, "ACCEPTED");
    expect((await transition(pickup.id, "READY")).statusCode).toBe(200);
    expect((await orderStatus(pickup.id)).dispatch).toBeNull();
  });

  it("solo los míos, sin ninguno en la app: no pide nada (los manda por su cuenta)", async () => {
    await setCouriers("OWN");
    const order = await placeOrder();
    await transition(order.id, "ACCEPTED");
    expect((await transition(order.id, "READY")).statusCode).toBe(200);
    expect((await orderStatus(order.id)).dispatch).toBeNull();
  });

  it("solo los míos: la oferta es del equipo toda la oferta; volver a ofertar la abre", async () => {
    await setCouriers("OWN");
    await req("POST", `/v1/merchants/${merchantId}/couriers`, { token: owner, payload: { phone: "3491 400-111" } });
    const c2Id = (await req("GET", "/v1/courier/me", { token: c2 })).json().id as string;
    const order = await placeOrder();
    await transition(order.id, "ACCEPTED");
    await transition(order.id, "READY");
    const [delivery] = await ctx.db.select().from(deliveries).where(eq(deliveries.orderId, order.id));
    expect(delivery).toMatchObject({ status: "OFFERED", teamOnly: true });
    expect(delivery!.priorityUntil?.getTime()).toBe(delivery!.offerExpiresAt?.getTime());

    const seen = async (token: string) => ((await offers(token)).json() as Array<{ id: string }>).some((o) => o.id === delivery!.id);
    expect(await seen(c1)).toBe(true);
    expect(await seen(c2)).toBe(false);
    expect((await accept(c2, delivery!.id)).json().error.details.reason).toBe("OFFER_RESERVED");
    // Aunque el equipo la rechace, no se abre a los demás ni les llega aviso.
    expect((await req("POST", `/v1/courier/offers/${delivery!.id}/decline`, { token: c1 })).statusCode).toBe(204);
    expect(await seen(c2)).toBe(false);
    const toC2 = (await ctx.db.select().from(notificationOutbox)).filter((n) => n.courierId === c2Id && n.orderId === order.id);
    expect(toC2).toEqual([]);

    // El comercio la vuelve a ofertar: vuelve la regla de siempre (90 s para el equipo y después todos).
    const re = await req("POST", `/v1/merchants/${merchantId}/deliveries/${delivery!.id}/reoffer`, { token: owner, payload: { feeMinor: 160000 } });
    expect(re.statusCode).toBe(200);
    const [after] = await ctx.db.select().from(deliveries).where(eq(deliveries.id, delivery!.id));
    expect(after!.teamOnly).toBe(false);
    expect(after!.priorityUntil!.getTime() - Date.now()).toBeLessThanOrEqual(90_000);
  });
});
