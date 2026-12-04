import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { courierProfiles, notificationOutbox } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Chat del pedido (ADR 0058): cliente ↔ comercio y cliente ↔ repartidor. */
let ctx: TestContext;
let buyer: string;
let admin: string;
let owner: string;
let stranger: string;
let courier: string;
let otherCourier: string;
let merchantId: string;
let branchId: string;
let zoneId: string;
let productId: string;
let seq = 0;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

const placeOrder = async () => {
  const res = await req("POST", "/v1/public/orders", {
    token: buyer,
    headers: { "idempotency-key": `chat-${++seq}-${Date.now()}` },
    payload: {
      merchantSlug: "heladeria-chat",
      branchId,
      fulfillmentType: "DELIVERY",
      deliveryZoneId: zoneId,
      deliveryAddress: { line: "Belgrano 456" },
      items: [{ productId, modifiers: [], quantity: 1 }],
    },
  });
  expect(res.statusCode).toBe(201);
  const { order, trackingToken } = res.json() as { order: { id: string }; trackingToken: string };
  return { id: order.id, token: trackingToken };
};
const transition = (orderId: string, to: string, reason?: string) =>
  req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to, ...(reason && { reason }) } });
const customerChat = (o: { id: string; token: string }, thread: string) =>
  req("GET", `/v1/public/orders/${o.id}/chat/${thread}`, { headers: { "x-order-token": o.token } });
const customerSays = (o: { id: string; token: string }, thread: string, body: string) =>
  req("POST", `/v1/public/orders/${o.id}/chat/${thread}`, { headers: { "x-order-token": o.token }, payload: { body } });
const merchantChat = (orderId: string, token = owner) => req("GET", `/v1/merchants/${merchantId}/orders/${orderId}/chat`, { token });
const merchantSays = (orderId: string, body: string) => req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/chat`, { token: owner, payload: { body } });
const track = async (o: { id: string; token: string }) => (await req("GET", `/v1/public/orders/${o.id}`, { headers: { "x-order-token": o.token } })).json();
const chatPushes = async (orderId: string) =>
  ctx.db
    .select()
    .from(notificationOutbox)
    .where(and(eq(notificationOutbox.orderId, orderId), eq(notificationOutbox.kind, "CHAT_MESSAGE")));

beforeAll(async () => {
  ctx = await createTestContext();
  buyer = await ctx.customerToken();
  admin = await ctx.adminToken();
  [owner, stranger, courier, otherCourier] = await Promise.all([ctx.tokenFor(), ctx.tokenFor(), ctx.tokenFor(), ctx.tokenFor()]).then((u) =>
    u.map((x) => x.token),
  );
  const cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Heladerías" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Heladería Chat", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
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
  zoneId = (
    await req("POST", `/v1/merchants/${merchantId}/branches/${branchId}/zones`, { token: owner, payload: { name: "Norte", feeMinor: 150000 } })
  ).json().id;
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
  productId = (
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name: "Kilo", priceMinor: 900000, variants: [], modifierGroups: [] } })
  ).json().id;
  for (const [token, name] of [
    [courier, "Juan Pérez"],
    [otherCourier, "Luis Díaz"],
  ] as const) {
    const id = (await req("POST", "/v1/courier/profile", { token, payload: { displayName: name, phone: "3491 555-000", vehicle: "MOTO", cityId } })).json().id;
    await req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload: { status: "APPROVED" } });
    await req("PATCH", "/v1/courier/me", { token, payload: { available: true } });
  }
});
afterAll(() => ctx.close());

describe("chat con el comercio (ADR 0058)", () => {
  it("van y vienen mensajes, con «sin leer» y los datos de contacto ocultos", async () => {
    const o = await placeOrder();
    const sent = await customerSays(o, "MERCHANT", "Hola, ¿pueden tocar el timbre 2B? Mi cel es 3491 15-555123");
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toMatchObject({ thread: "MERCHANT", open: true, counterpart: "Heladería Chat" });
    const mine = sent.json().messages[0];
    expect(mine).toMatchObject({ from: "CUSTOMER", mine: true, hidden: true });
    expect(mine.body).toContain("[dato oculto]");
    expect(mine.body).not.toContain("555123");

    // El tablero lo muestra sin leer, y leerlo lo marca.
    const board = async () =>
      ((await req("GET", `/v1/merchants/${merchantId}/orders`, { token: owner })).json() as Array<{ id: string; chatUnread: number }>).find(
        (x) => x.id === o.id,
      )!;
    expect((await board()).chatUnread).toBe(1);
    const read = (await merchantChat(o.id)).json();
    expect(read.counterpart).toBe("Ana");
    expect(read.messages[0]).toMatchObject({ from: "CUSTOMER", mine: false });
    expect((await board()).chatUnread).toBe(0);

    expect((await merchantSays(o.id, "¡Dale! Sale en 10")).statusCode).toBe(200);
    expect((await track(o)).chat).toEqual({ merchant: { open: true, unread: 1 }, courier: null });
    await customerChat(o, "MERCHANT");
    expect((await track(o)).chat.merchant.unread).toBe(0);
  });

  it("un aviso por tanda: no se repite mientras la otra parte no leyó", async () => {
    const o = await placeOrder();
    await customerSays(o, "MERCHANT", "Hola");
    await customerSays(o, "MERCHANT", "¿Están?");
    let pushes = await chatPushes(o.id);
    expect(pushes.filter((p) => p.status === "PENDING")).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ audience: "MERCHANT" });
    await merchantChat(o.id);
    await customerSays(o, "MERCHANT", "Gracias");
    pushes = await chatPushes(o.id);
    expect(pushes.filter((p) => p.status === "PENDING")).toHaveLength(1);
    expect(pushes).toHaveLength(2);
  });

  it("solo el comercio del pedido y el cliente con su token; terminado, queda para leer", async () => {
    const o = await placeOrder();
    expect((await merchantChat(o.id, stranger)).statusCode).toBe(404);
    expect((await customerChat({ id: o.id, token: "x".repeat(40) }, "MERCHANT")).statusCode).toBe(404);
    // Sin repartidor todavía, no hay conversación con él.
    expect((await customerChat(o, "COURIER")).statusCode).toBe(404);

    await customerSays(o, "MERCHANT", "Hola");
    expect((await transition(o.id, "REJECTED", "Nos quedamos sin helado")).statusCode).toBe(200);
    expect((await customerChat(o, "MERCHANT")).json()).toMatchObject({ open: false });
    const late = await customerSays(o, "MERCHANT", "¿Por qué?");
    expect(late.statusCode).toBe(409);
    expect(late.json().error.details?.reason ?? late.json().error.reason).toBe("CHAT_CLOSED");
  });
});

describe("chat con el repartidor (ADR 0058)", () => {
  it("desde que toma el envío hasta que lo entrega; el cliente ve solo su primer nombre", async () => {
    const o = await placeOrder();
    await transition(o.id, "ACCEPTED");
    const deliveryId = (await req("POST", `/v1/merchants/${merchantId}/orders/${o.id}/delivery`, { token: owner })).json().dispatch.id as string;
    expect((await req("GET", `/v1/courier/deliveries/${deliveryId}/chat`, { token: courier })).statusCode).toBe(404);
    expect((await req("POST", `/v1/courier/offers/${deliveryId}/accept`, { token: courier })).statusCode).toBe(200);

    expect((await track(o)).chat.courier).toEqual({ open: true, unread: 0, name: "Juan" });
    const sent = await customerSays(o, "COURIER", "Estoy en la puerta");
    expect(sent.json()).toMatchObject({ counterpart: "Juan", open: true });
    const [push] = (await chatPushes(o.id)).filter((p) => p.audience === "COURIER");
    const [profile] = await ctx.db.select().from(courierProfiles).where(eq(courierProfiles.displayName, "Juan Pérez"));
    expect(push).toMatchObject({ courierId: profile!.id });

    const mine = (await req("GET", "/v1/courier/deliveries", { token: courier })).json() as Array<{ id: string; chatUnread: number }>;
    expect(mine.find((d) => d.id === deliveryId)!.chatUnread).toBe(1);
    const chat = (await req("GET", `/v1/courier/deliveries/${deliveryId}/chat`, { token: courier })).json();
    expect(chat).toMatchObject({ counterpart: "Ana", open: true });
    expect(chat.messages).toHaveLength(1);
    // Otro repartidor no lo ve.
    expect((await req("GET", `/v1/courier/deliveries/${deliveryId}/chat`, { token: otherCourier })).statusCode).toBe(404);

    const reply = await req("POST", `/v1/courier/deliveries/${deliveryId}/chat`, {
      token: courier,
      payload: { body: "Llego en 5. Si no, escribime al +54 9 3491 555000" },
    });
    expect(reply.json().messages.at(-1)).toMatchObject({ from: "COURIER", mine: true, hidden: true });
    expect(reply.json().messages.at(-1).body).not.toContain("555000");
    const customerPush = (await chatPushes(o.id)).find((p) => p.audience === "CUSTOMER");
    expect(customerPush?.payload).toMatchObject({ title: "Juan te escribió", url: `/chat/${o.id}?thread=COURIER` });

    // El comercio no ve la conversación con el repartidor.
    expect((await merchantChat(o.id)).json().messages.every((m: { from: string }) => m.from !== "COURIER")).toBe(true);
  });
});
