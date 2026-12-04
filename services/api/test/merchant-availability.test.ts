import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { auditLogs, merchants } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Pausa y demora del comercio desde el navbar del panel (ADR 0056). */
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
const publicMerchant = async () => (await req("GET", "/v1/public/merchants/rotiseria-pausa")).json().merchant;
const listed = async () =>
  ((await req("GET", `/v1/public/cities/${citySlug}/merchants`)).json() as Array<{ slug: string }>).find((m) => m.slug === "rotiseria-pausa");
const placeOrder = async (extra: Body = {}) =>
  req("POST", "/v1/public/orders", {
    token: await ctx.customerToken(),
    headers: { "idempotency-key": `pausa-${++seq}-${Date.now()}` },
    payload: { merchantSlug: "rotiseria-pausa", branchId, fulfillmentType: "PICKUP", items: [{ productId, modifiers: [], quantity: 1 }], ...extra },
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
      payload: { displayName: "Rotisería Pausa", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId: city.id, addressLine: "San Martín 500", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: false },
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

describe("pausa y demora del comercio (ADR 0056)", () => {
  it("arranca abierto, sin demora", async () => {
    const me = (await req("GET", `/v1/merchants/${merchantId}`, { token: owner })).json();
    expect(me.availability).toEqual({ pausedAt: null, delay: null });
    expect(await publicMerchant()).toMatchObject({ paused: false, delayMinutes: null, prepMinutes: 20 });
  });

  it("solo los miembros la cambian, y solo con minutos permitidos", async () => {
    const stranger = (await ctx.tokenFor()).token;
    expect((await setAvailability({ mode: "PAUSED" }, stranger)).statusCode).toBe(404);
    expect((await setAvailability({ mode: "DELAYED", delayMinutes: 20 })).statusCode).toBe(400);
    expect((await setAvailability({ mode: "DELAYED" })).statusCode).toBe(400);
  });

  it("con demora: sigue tomando pedidos, el tiempo estimado sube y se ve el badge", async () => {
    const res = await setAvailability({ mode: "DELAYED", delayMinutes: 30 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ pausedAt: null, delay: { minutes: 30 } });
    expect(new Date(res.json().delay.until).getTime() - Date.now()).toBeGreaterThan(55 * 60_000);

    expect(await publicMerchant()).toMatchObject({ paused: false, delayMinutes: 30, prepMinutes: 50 });
    expect(await listed()).toMatchObject({ openNow: true, paused: false, delayMinutes: 30, prepMinutes: 50 });
    expect((await placeOrder()).statusCode).toBe(201);
  });

  it("la demora termina sola", async () => {
    await ctx.db.update(merchants).set({ delayUntil: new Date(Date.now() - 1_000) }).where(eq(merchants.id, merchantId));
    expect(await publicMerchant()).toMatchObject({ delayMinutes: null, prepMinutes: 20 });
    const me = (await req("GET", `/v1/merchants/${merchantId}`, { token: owner })).json();
    expect(me.availability.delay).toBeNull();
  });

  it("pausado: va con los cerrados, sin «abre a las», y no se puede pedir para ya", async () => {
    const res = await setAvailability({ mode: "PAUSED" });
    expect(res.json()).toMatchObject({ pausedAt: expect.any(String), delay: null });

    expect(await listed()).toMatchObject({ openNow: false, paused: true, opensNext: null });
    const pub = await publicMerchant();
    expect(pub).toMatchObject({ paused: true });
    expect(pub.branches[0].openNow).toBe(false);

    const blocked = await placeOrder();
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.details).toMatchObject({ reason: "MERCHANT_PAUSED" });
  });

  it("la pausa es manual: no se corta sola y volver a pausar no cambia desde cuándo", async () => {
    const first = (await req("GET", `/v1/merchants/${merchantId}`, { token: owner })).json().availability.pausedAt;
    const again = (await setAvailability({ mode: "PAUSED" })).json();
    expect(again.pausedAt).toBe(first);
  });

  it("al abrir vuelve a la lista y a tomar pedidos; queda en la auditoría", async () => {
    expect((await setAvailability({ mode: "OPEN" })).json()).toEqual({ pausedAt: null, delay: null });
    expect(await listed()).toMatchObject({ openNow: true, paused: false });
    expect((await placeOrder()).statusCode).toBe(201);

    const audits = await ctx.db.select().from(auditLogs).where(eq(auditLogs.action, "merchant.availability"));
    expect(audits.map((a) => (a.after as { mode: string }).mode)).toEqual(["DELAYED", "PAUSED", "PAUSED", "OPEN"]);
  });

  it("un comercio sin aprobar no se puede pausar", async () => {
    const other = (await ctx.tokenFor()).token;
    const rubro = (await req("GET", "/v1/categories?kind=MERCHANT")).json()[0].id;
    const draft = (
      await req("POST", "/v1/merchants", {
        token: other,
        payload: { displayName: "Borrador", legalName: "Juan Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 654321" },
      })
    ).json().id;
    const res = await req("PUT", `/v1/merchants/${draft}/availability`, { token: other, payload: { mode: "PAUSED" } });
    expect(res.statusCode).toBe(409);
  });
});
