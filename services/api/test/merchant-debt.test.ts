import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  merchantBillingCheckouts,
  merchants,
  notificationOutbox,
  settlementPayments,
  settlements,
  subscriptionPayments,
  subscriptionTerms,
} from "../src/db/schema";
import { createSecretBox } from "../src/lib/secret-box";
import { applyBillingPayment, createBillingCheckout, enforceBillingPauses, getMerchantDebtForAdmin } from "../src/modules/billing/merchant-debt";
import { subscriptionMonth } from "../src/modules/billing/subscriptions";
import type { PaymentGateway, ProviderPayment } from "../src/modules/payments/gateway";
import type { PaymentsContext } from "../src/modules/payments/service";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Mercado Pago falso, con la cuenta de Voyya: links de pago y pagos que el test aprueba. */
const mp = { payments: new Map<string, ProviderPayment>(), preferences: [] as Array<{ token: string; amount: number; ref: string; key: string }> };
const gateway = {
  createCheckoutPreference: async (token, input, key) => {
    mp.preferences.push({ token, amount: input.transactionAmount, ref: input.externalReference, key });
    return { id: `pref-${key}`, url: `https://mp.example/checkout/${key}` };
  },
  searchPayments: async (_token, ref) => [...mp.payments.values()].filter((p) => p.externalReference === ref).reverse(),
  getPayment: async (_token, id) => ({ ...mp.payments.get(id)! }),
} as PaymentGateway;
const HOOK_KEY = randomBytes(16).toString("hex");
const paymentsCtx: PaymentsContext = {
  gateway,
  box: createSecretBox(randomBytes(32).toString("base64")),
  publicKey: "public-key-de-prueba",
  notificationUrl: null,
  platformAccessToken: "pedilo-platform-token",
  panelUrl: "http://panel.test",
};

let ctx: TestContext;
let admin: string;
let owner: string;
let ownerId: string;
let buyer: string;
let merchantId: string;
let branchId: string;
let rubroId: string;
let settlementId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

// El mes pasado sin pagar ya está en mora; el actual también debe su cuota.
const current = subscriptionMonth();
const previous = (() => {
  const d = new Date(`${current}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
})();
const start = new Date(`${previous}-01T03:00:00Z`);
const day = (n: number) => new Date(start.getTime() + (n - 1) * 86_400_000);

const debt = (sync = false) => req("GET", `/v1/merchants/${merchantId}/debt${sync ? "?sync=true" : ""}`, { token: owner });
const visible = async () => {
  const list = (await req("GET", "/v1/public/cities/tostado/merchants")).json() as Array<{ id: string }>;
  return list.some((m) => m.id === merchantId);
};

beforeAll(async () => {
  ctx = await createTestContext({}, { payments: { ctx: paymentsCtx, webhookSecret: HOOK_KEY, panelUrl: "http://panel.test" } });
  admin = await ctx.adminToken();
  buyer = await ctx.customerToken();
  ({ token: owner, userId: ownerId } = await ctx.tokenFor());
  const cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (
    await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" } })
  ).json().id;
  rubroId = rubro;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "La Esquina", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", acceptsPickup: true },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });

  // Adherido desde el mes pasado a $25.000, y una liquidación de $12.000 que vence el día 4.
  await ctx.db.insert(subscriptionTerms).values({ merchantId, fromMonth: previous, amountMinor: 2_500_000, createdAt: new Date(start.getTime() - 86_400_000) });
  const [s] = await ctx.db
    .insert(settlements)
    .values({ merchantId, periodStart: new Date(start.getTime() - 7 * 86_400_000), periodEnd: start, totalMinor: 1_200_000, entryCount: 1, dueAt: day(4) })
    .returning();
  settlementId = s!.id;
});
afterAll(() => ctx.close());

describe("deuda y mora", () => {
  it("cuenta desde lo más viejo sin pagar: día 1 aviso, día 5 advertencia, día 10 pausa", async () => {
    const at1 = await getMerchantDebtForAdmin(ctx.db, paymentsCtx, merchantId, day(1));
    expect(at1).toMatchObject({ totalMinor: 3_700_000, stage: "NOTICE", day: 1, pausedAt: null, exempt: false, checkoutAvailable: true });
    expect(at1.items.map((i) => [i.kind, i.outstandingMinor])).toEqual([["SUBSCRIPTION", 2_500_000], ["SETTLEMENT", 1_200_000]]);
    expect(at1.pauseAt).toBe(day(10).toISOString());
    expect((await getMerchantDebtForAdmin(ctx.db, paymentsCtx, merchantId, day(5))).stage).toBe("WARNING");
    expect((await getMerchantDebtForAdmin(ctx.db, paymentsCtx, merchantId, day(10))).stage).toBe("PAUSED");
  });

  it("la cuota no cuenta antes de que el comercio se adhiera", async () => {
    // Adherido el día 8 del mes: ese mes empieza a contar el día 8.
    await ctx.db.update(subscriptionTerms).set({ createdAt: day(8) }).where(eq(subscriptionTerms.merchantId, merchantId));
    const late = await getMerchantDebtForAdmin(ctx.db, paymentsCtx, merchantId, day(9));
    expect(late.items[0]).toMatchObject({ kind: "SETTLEMENT" });
    expect(late.items[1]).toMatchObject({ kind: "SUBSCRIPTION", startsAt: day(8).toISOString() });
    await ctx.db.update(subscriptionTerms).set({ createdAt: new Date(start.getTime() - 86_400_000) }).where(eq(subscriptionTerms.merchantId, merchantId));
  });

  it("el día 10 se pausa: no aparece en la app ni recibe pedidos, pero el panel sigue andando", async () => {
    expect(await visible()).toBe(true);
    expect(await enforceBillingPauses(ctx.db, day(9))).toBe(0);
    expect(await enforceBillingPauses(ctx.db, day(10))).toBe(1);
    expect(await enforceBillingPauses(ctx.db, day(10))).toBe(0);

    expect(await visible()).toBe(false);
    expect((await req("GET", "/v1/public/merchants/la-esquina")).statusCode).toBe(404);
    const order = await req("POST", "/v1/public/orders", {
      token: buyer,
      headers: { "idempotency-key": `debt-${Date.now()}` },
      payload: { merchantSlug: "la-esquina", branchId, fulfillmentType: "PICKUP", items: [{ productId: randomUUID(), modifiers: [], quantity: 1 }] },
    });
    expect(order.statusCode).toBe(404);
    expect((await req("POST", `/v1/me/favorites/${merchantId}`, { token: buyer })).statusCode).toBe(404);

    const panel = await debt();
    expect(panel.statusCode).toBe(200);
    expect(panel.json()).toMatchObject({ stage: "PAUSED", pausedAt: day(10).toISOString() });
    const [push] = await ctx.db
      .select()
      .from(notificationOutbox)
      .where(and(eq(notificationOutbox.kind, "BILLING_PAUSED"), eq(notificationOutbox.merchantId, merchantId)));
    expect(push).toMatchObject({ audience: "MERCHANT", orderId: null });
    expect(push!.payload.url).toBe(`/m/${merchantId}/billing`);
  });

  it("el admin lo exime de la pausa, y al sacarle la exención se vuelve a pausar", async () => {
    const put = (exempt: boolean, token = admin) =>
      req("PUT", `/v1/admin/merchants/${merchantId}/billing-pause-exempt`, { token, payload: { exempt } });
    expect((await put(true, owner)).statusCode).toBe(403);
    expect((await put(true)).json()).toMatchObject({ exempt: true, pausedAt: null });
    expect(await visible()).toBe(true);
    expect(await enforceBillingPauses(ctx.db)).toBe(0);
    expect((await put(false)).json()).toMatchObject({ exempt: false, pausedAt: expect.any(String) });
    expect(await visible()).toBe(false);
  });
});

describe("lista de comercios (ADR 0091)", () => {
  type Item = { merchantId: string | null; name: string; situation: string };
  const directory = async () => (await req("GET", "/v1/admin/merchant-directory", { token: admin })).json() as { items: Item[]; receivableMinor: number };
  const signUp = (businessName: string, contact: string) =>
    req("POST", "/v1/public/interest", {
      payload: { audience: "MERCHANT", name: "Ana", contact, city: "Tostado", promoOptIn: false, answers: { businessName, category: "FOOD", delivery: "OWN", weeklyOrders: "UP_TO_20" } },
    });

  it("junta situación, cuota y deuda; solo para el admin", async () => {
    expect((await req("GET", "/v1/admin/merchant-directory", { token: owner })).statusCode).toBe(403);
    const { items, receivableMinor } = await directory();
    expect(receivableMinor).toBe(6_200_000);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      merchantId, name: "La Esquina", category: "Gastronomía", situation: "DEBT_PAUSED", phone: "+5493491123456",
      fee: { amountMinor: 2_500_000, status: "PENDING" }, debtMinor: 6_200_000, contact: null,
    });
  });

  it("suma a los interesados, y quien ya se registró con el mismo celular no se repite", async () => {
    expect((await signUp("La Esquina", "03491 123456")).statusCode).toBe(201);
    expect((await signUp("Kiosco Sol", "3491 555001")).statusCode).toBe(201);
    expect((await directory()).items.map((i) => [i.name, i.situation])).toEqual([["La Esquina", "DEBT_PAUSED"], ["Kiosco Sol", "INTERESTED"]]);
  });

  it("lo que espera revisión va primero", async () => {
    await ctx.db.insert(merchants).values({ displayName: "Zeta", legalName: "Zeta", taxId: "20111111112", slug: "zeta", categoryId: rubroId, contactPhone: "123", status: "PENDING_REVIEW", submittedAt: new Date() });
    const { items } = await directory();
    expect(items.map((i) => i.name)).toEqual(["Zeta", "La Esquina", "Kiosco Sol"]);
    expect(items[0]).toMatchObject({ phone: null, contactPhone: "123", fee: null, debtMinor: 0 });
  });
});

describe("pago con link de Mercado Pago", () => {
  let checkoutId: string;

  it("sin la cuenta de Voyya configurada no hay link", async () => {
    await expect(createBillingCheckout(ctx.db, null, merchantId, ownerId)).rejects.toMatchObject({ statusCode: 503 });
  });

  it("un link por todo lo pendiente; se reutiliza si el monto no cambió", async () => {
    expect((await req("POST", `/v1/merchants/${merchantId}/debt/checkout`, { token: (await ctx.tokenFor()).token })).statusCode).toBe(404);
    const res = await req("POST", `/v1/merchants/${merchantId}/debt/checkout`, { token: owner });
    expect(res.statusCode).toBe(200);
    // Mes pasado + este mes + la liquidación.
    expect(res.json()).toMatchObject({ amountMinor: 6_200_000 });
    expect(mp.preferences).toHaveLength(1);
    expect(mp.preferences[0]).toMatchObject({ token: "pedilo-platform-token", amount: 62_000 });
    checkoutId = mp.preferences[0]!.key;
    expect(mp.preferences[0]!.ref).toBe(`billing:${checkoutId}`);
    expect((await req("POST", `/v1/merchants/${merchantId}/debt/checkout`, { token: owner })).json().url).toBe(res.json().url);
    expect(mp.preferences).toHaveLength(1);
  });

  it("un pago que no corresponde no imputa nada", async () => {
    const bad: ProviderPayment = { id: "9001", status: "approved", statusDetail: null, externalReference: `billing:${checkoutId}`, transactionAmount: 100 };
    expect(await applyBillingPayment(ctx.db, bad)).toBe("El monto del pago no coincide con el cobro");
    const pending = { ...bad, transactionAmount: 62_000, status: "in_process" };
    expect(await applyBillingPayment(ctx.db, pending)).toBeNull();
    expect((await debt()).json().totalMinor).toBe(6_200_000);
  });

  it("al aprobarse se reparte de lo más viejo a lo más nuevo y la pausa se levanta sola", async () => {
    mp.payments.set("9002", { id: "9002", status: "approved", statusDetail: "accredited", externalReference: `billing:${checkoutId}`, transactionAmount: 62_000 });
    // El aviso de cada página no consulta a Mercado Pago; la página de pagos, sí (sin webhook).
    expect((await debt()).json().totalMinor).toBe(6_200_000);
    expect((await debt(true)).json()).toMatchObject({ totalMinor: 0, stage: "CURRENT", pausedAt: null });
    expect(await visible()).toBe(true);

    const months = await ctx.db.select().from(subscriptionPayments).where(eq(subscriptionPayments.merchantId, merchantId));
    expect(months.map((m) => [m.month, m.amountMinor, m.reference]).sort()).toEqual(
      [[current, 2_500_000, "Mercado Pago 9002"], [previous, 2_500_000, "Mercado Pago 9002"]].sort(),
    );
    const [paid] = await ctx.db.select().from(settlementPayments).where(eq(settlementPayments.settlementId, settlementId));
    expect(paid).toMatchObject({ amountMinor: 1_200_000, method: "MERCADO_PAGO" });
    const [checkout] = await ctx.db.select().from(merchantBillingCheckouts).where(eq(merchantBillingCheckouts.id, checkoutId));
    expect(checkout).toMatchObject({ status: "APPROVED", providerPaymentId: "9002", unallocatedMinor: 0 });

    // Otra vez el mismo pago (webhook repetido): no cambia nada.
    expect(await applyBillingPayment(ctx.db, mp.payments.get("9002")!)).toBeNull();
    expect(await ctx.db.select().from(subscriptionPayments).where(eq(subscriptionPayments.merchantId, merchantId))).toHaveLength(2);
    expect((await req("POST", `/v1/merchants/${merchantId}/debt/checkout`, { token: owner })).json().error.details.reason).toBe("NOTHING_DUE");
  });

  it("el webhook de un pago de la cuenta de Voyya también lo imputa", async () => {
    // Deuda nueva: otra liquidación.
    const [s] = await ctx.db
      .insert(settlements)
      .values({ merchantId, periodStart: start, periodEnd: day(8), totalMinor: 500_000, entryCount: 1, dueAt: day(15) })
      .returning();
    await req("POST", `/v1/merchants/${merchantId}/debt/checkout`, { token: owner });
    const key = mp.preferences.at(-1)!.key;
    mp.payments.set("9003", { id: "9003", status: "approved", statusDetail: "accredited", externalReference: `billing:${key}`, transactionAmount: 5_000 });

    const ts = Math.floor(Date.now() / 1000);
    const signature = `ts=${ts},v1=${createHmac("sha256", HOOK_KEY).update(`id:9003;request-id:billing-1;ts:${ts};`).digest("hex")}`;
    const hook = await req("POST", "/v1/webhooks/mercadopago?data.id=9003&type=payment", {
      payload: { type: "payment", data: { id: "9003" }, user_id: 123 },
      headers: { "x-request-id": "billing-1", "x-signature": signature },
    });
    expect(hook.statusCode).toBe(200);
    const [paid] = await ctx.db.select().from(settlementPayments).where(eq(settlementPayments.settlementId, s!.id));
    expect(paid).toMatchObject({ amountMinor: 500_000, method: "MERCADO_PAGO", reference: "Mercado Pago 9003" });
  });
});
