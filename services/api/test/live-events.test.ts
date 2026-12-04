import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { LiveEvent, LiveTopic } from "../src/lib/live-events";
import { liveTicket } from "../src/modules/live/routes";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Actualizaciones en vivo (SSE, ADR 0059). */
let ctx: TestContext;
let buyer: string;
let admin: string;
let owner: string;
let ownerId: string;
let stranger: string;
let courier: string;
let merchantId: string;
let branchId: string;
let zoneId: string;
let productId: string;
let seq = 0;
const SECRET = "test-order-token-secret";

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
    headers: { "idempotency-key": `live-${++seq}-${Date.now()}` },
    payload: {
      merchantSlug: "bar-en-vivo",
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
const transition = (orderId: string, to: string) =>
  req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to } });

/** Escucha un tema del canal y espera hasta que llegue un evento que cumpla `match`. */
function listen(topic: LiveTopic) {
  const events: LiveEvent[] = [];
  const off = ctx.live.subscribe(topic, (e) => events.push(e));
  return {
    events,
    off,
    async waitFor(match: (e: LiveEvent) => boolean, ms = 2_000) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (events.some(match)) return true;
        await new Promise((r) => setTimeout(r, 20));
      }
      return false;
    },
  };
}

beforeAll(async () => {
  ctx = await createTestContext();
  buyer = await ctx.customerToken();
  admin = await ctx.adminToken();
  const o = await ctx.tokenFor();
  owner = o.token;
  ownerId = o.userId;
  [stranger, courier] = await Promise.all([ctx.tokenFor(), ctx.tokenFor()]).then((u) => u.map((x) => x.token));
  const cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Bares" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Bar en vivo", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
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
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name: "Picada", priceMinor: 900000, variants: [], modifierGroups: [] } })
  ).json().id;
  const id = (await req("POST", "/v1/courier/profile", { token: courier, payload: { displayName: "Juan", phone: "3491 555-000", vehicle: "MOTO", cityId } })).json().id;
  await req("POST", `/v1/admin/couriers/${id}/review`, { token: admin, payload: { status: "APPROVED" } });
  await req("PATCH", "/v1/courier/me", { token: courier, payload: { available: true } });
});
afterAll(() => ctx.close());

describe("avisos en vivo (ADR 0059)", () => {
  it("un pedido nuevo y cada cambio de estado llegan al tablero y al seguimiento", async () => {
    const board = listen(`merchant:${merchantId}`);
    const o = await placeOrder();
    expect(await board.waitFor((e) => e.type === "orders" && e.orderId === o.id)).toBe(true);

    const tracking = listen(`order:${o.id}`);
    expect((await transition(o.id, "ACCEPTED")).statusCode).toBe(200);
    expect(await tracking.waitFor((e) => e.type === "order")).toBe(true);
    board.off();
    tracking.off();
  });

  it("la oferta llega al repartidor, y el chat a las dos partes", async () => {
    const me = (await req("GET", "/v1/courier/me", { token: courier })).json().id as string;
    const app = listen(`courier:${me}`);
    const o = await placeOrder();
    await transition(o.id, "ACCEPTED");
    const deliveryId = (await req("POST", `/v1/merchants/${merchantId}/orders/${o.id}/delivery`, { token: owner })).json().dispatch.id as string;
    expect(await app.waitFor((e) => e.type === "offers")).toBe(true);
    await req("POST", `/v1/courier/offers/${deliveryId}/accept`, { token: courier });
    expect(await app.waitFor((e) => e.type === "deliveries")).toBe(true);

    const tracking = listen(`order:${o.id}`);
    await req("POST", `/v1/public/orders/${o.id}/chat/COURIER`, { headers: { "x-order-token": o.token }, payload: { body: "Ya bajo" } });
    expect(await app.waitFor((e) => e.type === "chat" && e.deliveryId === deliveryId)).toBe(true);
    expect(await tracking.waitFor((e) => e.type === "chat" && e.thread === "COURIER")).toBe(true);
    app.off();
    tracking.off();
  });
});

describe("canales SSE (ADR 0059)", () => {
  it("sin el token del pedido, sin un pase válido o sin perfil de repartidor, no se conecta", async () => {
    const o = await placeOrder();
    expect((await req("GET", `/v1/public/orders/${o.id}/live`, { headers: { "x-order-token": "x".repeat(40) } })).statusCode).toBe(404);
    expect((await req("GET", `/v1/merchants/${merchantId}/live?ticket=nada`)).statusCode).toBe(404);
    // Un pase vencido, o de otro comercio, no sirve.
    const old = liveTicket(SECRET, merchantId, ownerId, Date.now() - 10 * 60_000).ticket;
    expect((await req("GET", `/v1/merchants/${merchantId}/live?ticket=${encodeURIComponent(old)}`)).statusCode).toBe(404);
    // El pase lo pide solo alguien del comercio.
    expect((await req("POST", `/v1/merchants/${merchantId}/live/ticket`, { token: stranger })).statusCode).toBe(404);
    expect((await req("GET", "/v1/courier/live", { token: stranger })).statusCode).toBe(404);
  });

  it("el tablero se conecta con su pase y recibe el aviso de un pedido nuevo", async () => {
    const { ticket } = (await req("POST", `/v1/merchants/${merchantId}/live/ticket`, { token: owner })).json() as { ticket: string };
    const address = await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const abort = new AbortController();
    const res = await fetch(`${address}/v1/merchants/${merchantId}/live?ticket=${encodeURIComponent(ticket)}`, { signal: abort.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const readUntil = async (needle: string) => {
      const until = Date.now() + 3_000;
      while (!text.includes(needle) && Date.now() < until) {
        const chunk = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), until - Date.now()))]);
        if (!chunk || chunk.done) break;
        text += decoder.decode(chunk.value, { stream: true });
      }
      return text.includes(needle);
    };
    expect(await readUntil("event: ready")).toBe(true);
    const o = await placeOrder();
    expect(await readUntil(`"orderId":"${o.id}"`)).toBe(true);
    expect(text).toContain("event: orders");
    abort.abort();
    await reader.cancel().catch(() => {});
  });
});
