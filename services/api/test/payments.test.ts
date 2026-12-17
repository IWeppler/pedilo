import { createHmac, randomBytes } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { merchantMpAccounts, mpWebhookEvents, orders, payments, refunds } from "../src/db/schema";
import { createSecretBox } from "../src/lib/secret-box";
import { expireUnpaidOrders, UNPAID_ORDER_TTL_MS } from "../src/modules/orders/service";
import { GatewayError, type PaymentGateway, type ProviderPayment } from "../src/modules/payments/gateway";
import { type PaymentsContext, processRefunds, reconcilePayments, renewSellerTokens, requestRefund } from "../src/modules/payments/service";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Mercado Pago falso: registra las llamadas y responde lo que diga cada test. */
function fakeGateway() {
  const calls = {
    create: [] as Array<{ token: string; amount: number; fee: number; key: string }>,
    refund: [] as Array<{ id: string; amount: number | null }>,
    refresh: 0,
  };
  const state = {
    nextStatus: "approved",
    refundError: null as GatewayError | null,
    searchError: null as GatewayError | null,
    payments: new Map<string, ProviderPayment>(),
    seq: 1000,
  };
  const gateway: PaymentGateway = {
    authorizationUrl: (s) => `https://auth.example/authorization?state=${s}`,
    exchangeCode: async (code) => {
      if (code === "bad") throw new GatewayError("invalid_grant", 400, true);
      return { accessToken: `seller-token-${code}`, refreshToken: `refresh-${code}`, userId: "777", expiresInSeconds: 180 * 86_400, liveMode: false, scope: "offline_access payments" };
    },
    refresh: async () => {
      calls.refresh++;
      return { accessToken: "seller-token-renewed", refreshToken: "refresh-renewed", userId: "777", expiresInSeconds: 180 * 86_400, liveMode: false, scope: null };
    },
    createPayment: async (token, input, key) => {
      calls.create.push({ token, amount: input.transactionAmount, fee: input.applicationFee, key });
      const p: ProviderPayment = {
        id: String(++state.seq),
        status: state.nextStatus,
        statusDetail: state.nextStatus === "approved" ? "accredited" : "cc_rejected_other_reason",
        externalReference: input.externalReference,
        transactionAmount: input.transactionAmount,
      };
      state.payments.set(p.id, p);
      return { ...p };
    },
    createWalletPreference: async (_token, _input, key) => ({ id: `pref-${key}` }),
    getPayment: async (_token, id) => ({ ...state.payments.get(id)! }),
    createCheckoutPreference: async (_token, _input, key) => ({ id: `pref-${key}`, url: `https://mp.example/checkout/${key}` }),
    searchPayments: async (_token, reference) => {
      if (state.searchError) throw state.searchError;
      return [...state.payments.values()].filter((p) => p.externalReference === reference).reverse().map((p) => ({ ...p }));
    },
    refund: async (_token, id, amount) => {
      if (state.refundError) throw state.refundError;
      calls.refund.push({ id, amount });
      return { id: `r-${id}-${calls.refund.length}`, status: "approved" };
    },
  };
  return { gateway, calls, state };
}

// Generado por corrida: nunca un secreto fijo en el repo.
const HOOK_KEY = randomBytes(16).toString("hex");
const fake = fakeGateway();
const box = createSecretBox(randomBytes(32).toString("base64"));
const paymentsCtx: PaymentsContext = { gateway: fake.gateway, box, publicKey: "public-key-de-prueba", notificationUrl: null };

let ctx: TestContext;
/** Cliente registrado: solo así se puede pedir (ADR 0026). */
let buyer: string;
let admin: string;
let owner: string;
let merchantId: string;
let branchId: string;
let productId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

let seq = 0;
const cardOrder = (paymentMethod = "MERCADO_PAGO") =>
  req("POST", "/v1/public/orders", {
    token: buyer,
    headers: { "idempotency-key": `pay-${++seq}-${Date.now()}` },
    payload: {
      merchantSlug: "kiosco-tarjeta",
      branchId,
      fulfillmentType: "PICKUP",
      paymentMethod,
      items: [{ productId, modifiers: [], quantity: 1 }],
    },
  });
const card = { token: "card-token-123", paymentMethodId: "master", payer: { email: "comprador@test.com", identification: { type: "DNI", number: "12345678" } } };
const pay = (orderId: string, token: string, key = `att-${++seq}-${Date.now()}`) =>
  req("POST", `/v1/public/orders/${orderId}/payments`, { headers: { "x-order-token": token, "idempotency-key": key }, payload: card });
const transition = (orderId: string, to: string, extra: Body = {}) =>
  req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to, ...extra } });

/** Pedido con tarjeta ya pagado. */
async function paidOrder() {
  fake.state.nextStatus = "approved";
  const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string; totalMinor: number }; trackingToken: string };
  const res = await pay(order.id, trackingToken);
  expect(res.json()).toMatchObject({ status: "APPROVED", orderStatus: "PLACED" });
  return { orderId: order.id, token: trackingToken, totalMinor: order.totalMinor };
}

async function connect(code = "ok") {
  const { url } = (await req("POST", `/v1/merchants/${merchantId}/mercadopago/connect`, { token: owner })).json() as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  return { state, res: await req("GET", `/v1/payments/mercadopago/oauth/callback?code=${code}&state=${state}`) };
}

beforeAll(async () => {
  ctx = await createTestContext({}, { payments: { ctx: paymentsCtx, webhookSecret: HOOK_KEY, panelUrl: "http://panel.test" } });
  buyer = await ctx.customerToken();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  const cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Kiosco", commissionCategory: "KIOSK" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Kiosco Tarjeta", legalName: "Ana López", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, { token: owner, payload: { name: "Centro", cityId, addressLine: "San Martín 1", acceptsPickup: true } })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
  productId = (
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name: "Combo", priceMinor: 1_000_000, variants: [], modifierGroups: [] } })
  ).json().id;
});
afterAll(async () => {
  await ctx.close();
});

describe("conexión del comercio (OAuth)", () => {
  it("sin conectar no se ofrece tarjeta y pedir con tarjeta da 409", async () => {
    expect((await req("GET", "/v1/public/merchants/kiosco-tarjeta")).json().merchant.payment.card).toBe(false);
    expect((await cardOrder()).json().error.details.reason).toBe("PAYMENT_METHOD_NOT_AVAILABLE");
    expect((await req("GET", "/v1/payments/config")).json()).toEqual({ enabled: true, publicKey: "public-key-de-prueba" });
  });

  it("solo el dueño conecta; el state es de un solo uso; los tokens quedan cifrados", async () => {
    const stranger = (await ctx.tokenFor()).token;
    expect((await req("POST", `/v1/merchants/${merchantId}/mercadopago/connect`, { token: stranger })).statusCode).not.toBe(200);

    const failed = await connect("bad");
    expect(failed.res.headers.location).toBe(`http://panel.test/m/${merchantId}/profile?mp=error`);

    const { state, res } = await connect("ok");
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`http://panel.test/m/${merchantId}/profile?mp=connected`);
    // Reusar el state no vuelve a conectar.
    expect((await req("GET", `/v1/payments/mercadopago/oauth/callback?code=otro&state=${state}`)).headers.location).toBe("http://panel.test/?mp=error");

    const [row] = await ctx.db.select().from(merchantMpAccounts).where(eq(merchantMpAccounts.merchantId, merchantId));
    expect(row!.accessTokenEnc).not.toContain("seller-token");
    expect(box.open(row!.accessTokenEnc)).toBe("seller-token-ok");

    const status = (await req("GET", `/v1/merchants/${merchantId}/mercadopago`, { token: owner })).json();
    expect(status).toMatchObject({ connected: true, mpUserId: "777", liveMode: false, available: true });
    expect(JSON.stringify(status)).not.toContain("token");
    expect((await req("GET", "/v1/public/merchants/kiosco-tarjeta")).json().merchant.payment.card).toBe(true);
  });
});

describe("cobro con split", () => {
  it("el pedido espera el pago y al aprobarse pasa al comercio", async () => {
    const created = (await cardOrder()).json() as { order: { id: string; status: string; totalMinor: number }; trackingToken: string };
    expect(created.order.status).toBe("PENDING_PAYMENT");
    const pulse = (await req("GET", `/v1/merchants/${merchantId}/orders/pulse`, { token: owner })).json();
    expect(JSON.stringify(pulse)).not.toContain(created.order.id);
    const listed = (await req("GET", `/v1/merchants/${merchantId}/orders`, { token: owner })).json();
    expect(JSON.stringify(listed)).not.toContain(created.order.id);

    fake.state.nextStatus = "approved";
    const key = `att-fixed-${Date.now()}`;
    const res = await pay(created.order.id, created.trackingToken, key);
    expect(res.json()).toMatchObject({ status: "APPROVED", providerStatus: "approved", orderStatus: "PLACED" });
    expect(fake.calls.create.at(-1)).toMatchObject({ token: "seller-token-ok", amount: 10_000, fee: 0, key });

    // Mismo Idempotency-Key: no se cobra dos veces.
    const before = fake.calls.create.length;
    expect((await pay(created.order.id, created.trackingToken, key)).json().status).toBe("APPROVED");
    expect(fake.calls.create.length).toBe(before);
    // Otro intento con el pedido ya pagado: 409.
    expect((await pay(created.order.id, created.trackingToken)).json().error.details.reason).toBe("NOT_PAYABLE");
    // Con otro token de seguimiento no se paga.
    expect((await pay(created.order.id, "token-equivocado-123")).statusCode).toBe(404);

    const [order] = await ctx.db.select().from(orders).where(eq(orders.id, created.order.id));
    expect(order).toMatchObject({ paymentStatus: "APPROVED" });
    expect(order!.acceptDeadlineAt).not.toBeNull();
    const after = (await req("GET", `/v1/merchants/${merchantId}/orders`, { token: owner })).json();
    expect(JSON.stringify(after)).toContain(created.order.id);
  });

  it("un rechazo deja reintentar con otra tarjeta", async () => {
    const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string }; trackingToken: string };
    fake.state.nextStatus = "rejected";
    expect((await pay(order.id, trackingToken)).json()).toMatchObject({ status: "REJECTED", orderStatus: "PENDING_PAYMENT" });
    fake.state.nextStatus = "approved";
    expect((await pay(order.id, trackingToken)).json()).toMatchObject({ status: "APPROVED", orderStatus: "PLACED" });
  });

  it("en proceso: se confirma consultando el estado (los pagos de prueba no mandan webhooks)", async () => {
    const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string }; trackingToken: string };
    fake.state.nextStatus = "in_process";
    expect((await pay(order.id, trackingToken)).json()).toMatchObject({ status: "PENDING", orderStatus: "PENDING_PAYMENT" });
    expect((await pay(order.id, trackingToken)).json().error.details.reason).toBe("PAYMENT_IN_PROGRESS");
    const [row] = await ctx.db.select().from(payments).where(eq(payments.orderId, order.id));
    fake.state.payments.get(row!.providerPaymentId!)!.status = "approved";
    const status = await req("GET", `/v1/public/orders/${order.id}/payment`, { headers: { "x-order-token": trackingToken } });
    expect(status.json().payment).toMatchObject({ status: "APPROVED", orderStatus: "PLACED" });
  });

  it("con la clave de pago de otro pedido no se ve cómo salió ese pago", async () => {
    fake.state.nextStatus = "approved";
    const mine = (await cardOrder()).json();
    const other = (await cardOrder()).json();
    expect((await pay(mine.order.id, mine.trackingToken, "clave-repetida")).statusCode).toBe(200);
    const res = await pay(other.order.id, other.trackingToken, "clave-repetida");
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.reason).toBe("PAYMENT_MISMATCH");
  });

  it("con tarjeta la comisión no es deuda del comercio", async () => {
    const before = (await req("GET", `/v1/merchants/${merchantId}/billing`, { token: owner })).json().balanceMinor as number;
    const o = await paidOrder();
    for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) await transition(o.orderId, to);
    expect((await req("GET", `/v1/merchants/${merchantId}/billing`, { token: owner })).json().balanceMinor).toBe(before);
  });

  it("solo la tarifa de servicio va en el split y no genera deuda", async () => {
    const fee = (payload: Record<string, unknown>) => req("PUT", "/v1/admin/service-fee", { token: admin, payload });
    await fee({ amountMinor: 30000, startsAt: new Date(Date.now() - 60_000).toISOString() });
    try {
      const before = (await req("GET", `/v1/merchants/${merchantId}/billing`, { token: owner })).json().balanceMinor as number;
      const o = await paidOrder();
      expect(o.totalMinor).toBe(1_030_000);
      expect(fake.calls.create.at(-1)).toMatchObject({ amount: 10_300, fee: 300 });
      for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) await transition(o.orderId, to);
      expect((await req("GET", `/v1/merchants/${merchantId}/billing`, { token: owner })).json().balanceMinor).toBe(before);
    } finally {
      await fee({ amountMinor: 30000, startsAt: null });
    }
  });

  it("sin pagar a los 30 minutos, el pedido vence", async () => {
    const { order } = (await cardOrder()).json() as { order: { id: string } };
    expect(await expireUnpaidOrders(ctx.db, new Date(Date.now() + UNPAID_ORDER_TTL_MS + 1000))).toBeGreaterThanOrEqual(1);
    const [row] = await ctx.db.select().from(orders).where(eq(orders.id, order.id));
    expect(row).toMatchObject({ status: "EXPIRED", paymentStatus: "CANCELLED" });
  });
});

describe("pantalla de pago", () => {
  it("se sirve sin caché, sin referrer y con la public key pedida aparte (no incrustada)", async () => {
    const res = await req("GET", "/pay/00000000-0000-0000-0000-000000000000");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    // El Payment Brick es el que acepta tarjeta y también saldo de la cuenta; el de tarjetas, no.
    expect(res.body).toContain('.create("payment", "brick"');
    expect(res.body).not.toContain("cardPayment");
    expect(res.body).toContain("selectedPaymentMethod");
    expect(res.body).not.toContain("public-key-de-prueba");
  });
});

describe("webhook", () => {
  const sign = (dataId: string, requestId: string, ts = Math.floor(Date.now() / 1000)) =>
    `ts=${ts},v1=${createHmac("sha256", HOOK_KEY).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest("hex")}`;

  it("firma inválida → 401; válida → consulta el pago y lo aplica, una sola vez", async () => {
    const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string }; trackingToken: string };
    fake.state.nextStatus = "in_process";
    await pay(order.id, trackingToken);
    const [row] = await ctx.db.select().from(payments).where(eq(payments.orderId, order.id));
    const dataId = row!.providerPaymentId!;
    const url = `/v1/webhooks/mercadopago?data.id=${dataId}&type=payment`;
    const payload = { type: "payment", action: "payment.updated", data: { id: dataId }, user_id: 777 };

    expect((await req("POST", url, { payload, headers: { "x-request-id": "req-1", "x-signature": sign(dataId, "otro-request") } })).statusCode).toBe(401);
    expect((await req("POST", url, { payload, headers: { "x-request-id": "req-1" } })).statusCode).toBe(401);

    fake.state.payments.get(dataId)!.status = "approved";
    expect((await req("POST", url, { payload, headers: { "x-request-id": "req-1", "x-signature": sign(dataId, "req-1") } })).statusCode).toBe(200);
    const [after] = await ctx.db.select().from(orders).where(eq(orders.id, order.id));
    expect(after).toMatchObject({ status: "PLACED", paymentStatus: "APPROVED" });
    // Reintento del mismo aviso: 200 y sin efectos.
    expect((await req("POST", url, { payload, headers: { "x-request-id": "req-1", "x-signature": sign(dataId, "req-1") } })).statusCode).toBe(200);
  });
});

describe("reembolsos", () => {
  it("el comercio rechaza un pedido pagado → devolución total confirmada por el proveedor", async () => {
    const o = await paidOrder();
    expect((await transition(o.orderId, "REJECTED", { reason: "Nos quedamos sin stock" })).statusCode).toBe(200);
    let [row] = await ctx.db.select().from(orders).where(eq(orders.id, o.orderId));
    expect(row!.paymentStatus).toBe("REFUND_PENDING");

    expect(await processRefunds(ctx.db, paymentsCtx)).toBeGreaterThanOrEqual(1);
    expect(fake.calls.refund.at(-1)).toMatchObject({ amount: null });
    [row] = await ctx.db.select().from(orders).where(eq(orders.id, o.orderId));
    expect(row!.paymentStatus).toBe("REFUNDED");
  });

  async function agreedClaim(amountMinor: number) {
    const o = await paidOrder();
    for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) await transition(o.orderId, to);
    const claimId = (
      await req("POST", `/v1/public/orders/${o.orderId}/claim`, {
        headers: { "x-order-token": o.token },
        payload: { reason: "MISSING_ITEM", description: "Faltó una gaseosa" },
      })
    ).json().id as string;
    await req("POST", `/v1/merchants/${merchantId}/claims/${claimId}/propose`, { token: owner, payload: { type: "REFUND_PARTIAL", amountMinor } });
    await req("POST", `/v1/public/orders/${o.orderId}/claim/respond`, { headers: { "x-order-token": o.token }, payload: { accept: true } });
    const res = await req("POST", `/v1/merchants/${merchantId}/claims/${claimId}/refunded`, { token: owner, payload: {} });
    return { ...o, claimId, res };
  }
  const claimOf = async (orderId: string, token: string) =>
    (await req("GET", `/v1/public/orders/${orderId}/claim`, { headers: { "x-order-token": token } })).json().claim;

  it("reclamo con devolución parcial: queda en proceso hasta que Mercado Pago confirma", async () => {
    const c = await agreedClaim(300_000);
    expect(c.res.json().status).toBe("PAYMENT_REFUND_PENDING");
    await processRefunds(ctx.db, paymentsCtx);
    expect(fake.calls.refund.at(-1)).toMatchObject({ amount: 3_000 });
    expect(await claimOf(c.orderId, c.token)).toMatchObject({ status: "RESOLVED", refundedMinor: 300_000 });
    const [row] = await ctx.db.select().from(orders).where(eq(orders.id, c.orderId));
    expect(row!.paymentStatus).toBe("PARTIALLY_REFUNDED");
  });

  it("si Mercado Pago rechaza la devolución, no hay éxito falso: el reclamo va a Voyya", async () => {
    const c = await agreedClaim(200_000);
    fake.state.refundError = new GatewayError("insufficient_amount", 400, true);
    await processRefunds(ctx.db, paymentsCtx);
    fake.state.refundError = null;
    expect((await claimOf(c.orderId, c.token)).status).toBe("ESCALATED");
    const [refund] = await ctx.db.select().from(refunds).where(eq(refunds.claimId, c.claimId));
    expect(refund).toMatchObject({ status: "FAILED" });
    const [row] = await ctx.db.select().from(orders).where(eq(orders.id, c.orderId));
    expect(row!.paymentStatus).toBe("REFUND_BLOCKED");
  });

  it("dos devoluciones del mismo pago a la vez se suman, y una ya cerrada no se vuelve a contar", async () => {
    const o = await paidOrder();
    const ask = (amountMinor: number) => ctx.db.transaction((tx) => requestRefund(tx, { orderId: o.orderId, amountMinor, reason: "Faltó algo" }));
    await ask(100_000);
    await ask(50_000);
    const original = fake.gateway.refund;
    let nested = false;
    // Mientras una máquina espera a Mercado Pago, otra procesa las dos (a la primera se le venció el turno).
    fake.gateway.refund = async (...args) => {
      const res = await original(...args);
      if (!nested) {
        nested = true;
        await processRefunds(ctx.db, paymentsCtx, new Date(Date.now() + 10 * 60_000));
      }
      return res;
    };
    await processRefunds(ctx.db, paymentsCtx, new Date(), 1).finally(() => (fake.gateway.refund = original));
    const [row] = await ctx.db.select().from(payments).where(eq(payments.orderId, o.orderId));
    expect(row).toMatchObject({ refundedMinor: 150_000, status: "PARTIALLY_REFUNDED" });
  });

  it("error transitorio: se reintenta más tarde", async () => {
    const o = await paidOrder();
    await transition(o.orderId, "REJECTED", { reason: "Cerramos temprano" });
    fake.state.refundError = new GatewayError("timeout", null, false);
    const now = new Date();
    await processRefunds(ctx.db, paymentsCtx, now);
    fake.state.refundError = null;
    const [pending] = await ctx.db.select().from(refunds).where(eq(refunds.orderId, o.orderId));
    expect(pending).toMatchObject({ status: "PENDING", attempts: 1 });
    await processRefunds(ctx.db, paymentsCtx, new Date(now.getTime() + 10 * 60_000));
    const [done] = await ctx.db.select().from(refunds).where(eq(refunds.orderId, o.orderId));
    expect(done).toMatchObject({ status: "APPROVED" });
  });
});

describe("cobros dobles y pagos tardíos", () => {
  const sign = (dataId: string, requestId: string, ts = Math.floor(Date.now() / 1000)) =>
    `ts=${ts},v1=${createHmac("sha256", HOOK_KEY).update(`id:${dataId};request-id:${requestId};ts:${ts};`).digest("hex")}`;
  const hook = (dataId: string, requestId = `late-${++seq}`) =>
    req("POST", `/v1/webhooks/mercadopago?data.id=${dataId}&type=payment`, {
      payload: { type: "payment", data: { id: dataId }, user_id: 777 },
      headers: { "x-request-id": requestId, "x-signature": sign(dataId, requestId) },
    });
  const newOrder = async () => {
    const res = await cardOrder();
    expect(res.statusCode).toBe(201);
    return res.json() as { order: { id: string; totalMinor: number }; trackingToken: string };
  };
  const wallet = async (orderId: string, token: string) =>
    expect((await req("POST", `/v1/public/orders/${orderId}/wallet-preference`, { headers: { "x-order-token": token, "idempotency-key": `pref-${++seq}-${Date.now()}` } })).statusCode).toBe(200);
  /** Pago hecho en Mercado Pago sin pasar por nuestra API (checkout de Wallet). */
  const walletPaid = (order: { id: string; totalMinor: number }, status = "approved") => {
    const id = String(++fake.state.seq);
    fake.state.payments.set(id, { id, status, statusDetail: null, externalReference: order.id, transactionAmount: order.totalMinor / 100 });
    return id;
  };
  const orderRow = async (id: string) => (await ctx.db.select().from(orders).where(eq(orders.id, id)))[0]!;
  const paymentRows = (id: string) => ctx.db.select().from(payments).where(eq(payments.orderId, id));
  const refundRows = (id: string) => ctx.db.select().from(refunds).where(eq(refunds.orderId, id));
  const chargedAtProvider = (id: string) => [...fake.state.payments.values()].filter((p) => p.externalReference === id && p.status === "approved").length;
  /** Mercado Pago no contesta. `charged`: igual llegó a cobrar. */
  const payWithTimeout = async (orderId: string, token: string, charged: boolean) => {
    const original = fake.gateway.createPayment;
    fake.state.nextStatus = "approved";
    let providerId = "";
    fake.gateway.createPayment = async (...args) => {
      if (charged) providerId = (await original(...args)).id;
      throw new GatewayError("timeout", null, false);
    };
    try {
      return { res: await pay(orderId, token), providerId };
    } finally {
      fake.gateway.createPayment = original;
    }
  };
  const withoutSearch = async <T>(run: () => Promise<T>) => {
    fake.state.searchError = new GatewayError("timeout", null, false);
    try {
      return await run();
    } finally {
      fake.state.searchError = null;
    }
  };

  it("sin respuesta de Mercado Pago, el pago queda en revisión y el aviso lo confirma", async () => {
    const { order, trackingToken } = await newOrder();
    const { res, providerId } = await withoutSearch(() => payWithTimeout(order.id, trackingToken, true));
    expect(res.json()).toMatchObject({ status: "PENDING", orderStatus: "PENDING_PAYMENT" });
    expect((await hook(providerId)).statusCode).toBe(200);
    expect(await orderRow(order.id)).toMatchObject({ status: "PLACED", paymentStatus: "APPROVED" });
    expect(await paymentRows(order.id)).toHaveLength(1);
  });

  it("sin respuesta pero cobrado: reintentar no cobra de nuevo", async () => {
    const { order, trackingToken } = await newOrder();
    await withoutSearch(() => payWithTimeout(order.id, trackingToken, true));
    // Mientras no se sabe qué pasó, no se cobra otra vez.
    const blind = await withoutSearch(() => pay(order.id, trackingToken));
    expect(blind.json().error.details.reason).toBe("PAYMENT_IN_PROGRESS");
    expect((await pay(order.id, trackingToken)).json()).toMatchObject({ status: "APPROVED", orderStatus: "PLACED" });
    expect(chargedAtProvider(order.id)).toBe(1);
  });

  it("sin respuesta y sin cobro: a los minutos deja pagar de nuevo", async () => {
    const { order, trackingToken } = await newOrder();
    await payWithTimeout(order.id, trackingToken, false);
    expect((await pay(order.id, trackingToken)).json().error.details.reason).toBe("PAYMENT_IN_PROGRESS");
    await ctx.db.update(payments).set({ createdAt: new Date(Date.now() - 6 * 60_000) }).where(eq(payments.orderId, order.id));
    expect((await pay(order.id, trackingToken)).json()).toMatchObject({ status: "APPROVED", orderStatus: "PLACED" });
    expect(chargedAtProvider(order.id)).toBe(1);
  });

  it("dos intentos a la vez cobran una sola vez", async () => {
    const { order, trackingToken } = await newOrder();
    fake.state.nextStatus = "approved";
    // Los dos pasan los controles previos antes de que alguno guarde su intento.
    await ctx.db.update(merchantMpAccounts).set({ expiresAt: new Date(Date.now() + 1000) });
    const original = fake.gateway.refresh;
    let waiting = 0;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    fake.gateway.refresh = async () => {
      if (++waiting === 2) open();
      await gate;
      return { accessToken: "seller-token-ok", refreshToken: `refresh-${waiting}`, userId: "777", expiresInSeconds: 180 * 86_400, liveMode: false, scope: null };
    };
    const results = await Promise.all([pay(order.id, trackingToken), pay(order.id, trackingToken)]);
    fake.gateway.refresh = original;
    expect(waiting).toBe(2);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(chargedAtProvider(order.id)).toBe(1);
  });

  it("paga con tarjeta y después con saldo: devuelve solo el segundo y el pedido sigue pagado", async () => {
    const { order, trackingToken } = await newOrder();
    await wallet(order.id, trackingToken);
    fake.state.nextStatus = "approved";
    expect((await pay(order.id, trackingToken)).json().status).toBe("APPROVED");
    const second = walletPaid(order);
    await hook(second);
    await hook(second);
    expect(await refundRows(order.id)).toHaveLength(1);
    await processRefunds(ctx.db, paymentsCtx);
    expect(fake.calls.refund.filter((r) => r.id === second)).toHaveLength(1);
    expect(await orderRow(order.id)).toMatchObject({ status: "PLACED", paymentStatus: "APPROVED" });
    const shown = await req("GET", `/v1/public/orders/${order.id}/payment`, { headers: { "x-order-token": trackingToken } });
    expect(shown.json().payment.status).toBe("APPROVED");
  });

  it("con un duplicado sin devolver todavía, rechazar el pedido devuelve cada pago una vez", async () => {
    const { order, trackingToken } = await newOrder();
    await wallet(order.id, trackingToken);
    fake.state.nextStatus = "approved";
    await pay(order.id, trackingToken);
    const first = (await paymentRows(order.id)).find((p) => p.status === "APPROVED")!.providerPaymentId!;
    const second = walletPaid(order);
    await hook(second);
    await transition(order.id, "REJECTED", { reason: "Sin stock" });
    await processRefunds(ctx.db, paymentsCtx);
    expect(fake.calls.refund.filter((r) => r.id === first || r.id === second).map((r) => r.id).sort()).toEqual([first, second].sort());
    expect((await orderRow(order.id)).paymentStatus).toBe("REFUNDED");
  });

  it("se aprueba con el pedido ya vencido: se devuelve", async () => {
    const { order, trackingToken } = await newOrder();
    fake.state.nextStatus = "in_process";
    await pay(order.id, trackingToken);
    const providerId = (await paymentRows(order.id))[0]!.providerPaymentId!;
    await expireUnpaidOrders(ctx.db, new Date(Date.now() + UNPAID_ORDER_TTL_MS + 1000));
    fake.state.payments.get(providerId)!.status = "approved";
    await hook(providerId);
    expect(await orderRow(order.id)).toMatchObject({ status: "EXPIRED", paymentStatus: "REFUND_PENDING" });
    await processRefunds(ctx.db, paymentsCtx);
    expect(fake.calls.refund.filter((r) => r.id === providerId)).toHaveLength(1);
    expect((await orderRow(order.id)).paymentStatus).toBe("REFUNDED");
  });

  it("si falla la consulta, el aviso responde 500 y el reenvío confirma el pedido", async () => {
    const { order, trackingToken } = await newOrder();
    await wallet(order.id, trackingToken);
    const providerId = walletPaid(order);
    const original = fake.gateway.getPayment;
    fake.gateway.getPayment = async () => {
      throw new GatewayError("503", 503, false);
    };
    const failed = await hook(providerId, "aviso-reenviado");
    fake.gateway.getPayment = original;
    expect(failed.statusCode).toBe(500);
    expect((await hook(providerId, "aviso-reenviado")).statusCode).toBe(200);
    expect((await orderRow(order.id)).status).toBe("PLACED");
    const [event] = await ctx.db.select().from(mpWebhookEvents).where(eq(mpWebhookEvents.requestId, "aviso-reenviado"));
    expect(event).toMatchObject({ error: null, processedAt: expect.any(Date) });
  });

  it("un aviso que nunca se va a poder aplicar no pide reenvíos", async () => {
    const providerId = walletPaid({ id: "11111111-1111-4111-8111-111111111111", totalMinor: 1_000_000 });
    expect((await hook(providerId, "aviso-sin-pedido")).statusCode).toBe(200);
    const [event] = await ctx.db.select().from(mpWebhookEvents).where(eq(mpWebhookEvents.requestId, "aviso-sin-pedido"));
    expect(event).toMatchObject({ error: expect.any(String), processedAt: expect.any(Date) });
  });

  it("con saldo: un rechazo y después un pago aprobado en el mismo checkout confirman el pedido", async () => {
    const { order, trackingToken } = await newOrder();
    await wallet(order.id, trackingToken);
    await hook(walletPaid(order, "rejected"));
    expect((await orderRow(order.id)).status).toBe("PENDING_PAYMENT");
    await hook(walletPaid(order));
    expect((await orderRow(order.id)).status).toBe("PLACED");
    expect(await refundRows(order.id)).toHaveLength(0);
  });

  it("después de una devolución parcial, un aviso nuevo no cambia el pago ni devuelve el resto", async () => {
    const o = await paidOrder();
    await ctx.db.transaction((tx) => requestRefund(tx, { orderId: o.orderId, amountMinor: 100_000, reason: "Faltó un producto" }));
    await processRefunds(ctx.db, paymentsCtx);
    const [before] = await paymentRows(o.orderId);
    expect(before!.status).toBe("PARTIALLY_REFUNDED");
    await hook(before!.providerPaymentId!);
    expect((await paymentRows(o.orderId))[0]).toMatchObject({ status: "PARTIALLY_REFUNDED", refundedMinor: 100_000 });
    expect(await refundRows(o.orderId)).toHaveLength(1);
  });

  it("una devolución que Mercado Pago rechaza aparece en «En vivo» del admin", async () => {
    const o = await paidOrder();
    await transition(o.orderId, "REJECTED", { reason: "Sin stock" });
    fake.state.refundError = new GatewayError("saldo insuficiente", 400, true);
    await processRefunds(ctx.db, paymentsCtx);
    fake.state.refundError = null;
    const blocked = async () =>
      ((await req("GET", "/v1/admin/live", { token: admin })).json().blockedRefunds as Array<{ orderId: string }>).find((b) => b.orderId === o.orderId);
    expect(await blocked()).toMatchObject({ status: "REFUND_BLOCKED", lastError: "saldo insuficiente" });
    // Se vuelve a intentar y sale bien: deja de ser alerta.
    await ctx.db.transaction((tx) => requestRefund(tx, { orderId: o.orderId, amountMinor: null, reason: "Reintento" }));
    await processRefunds(ctx.db, paymentsCtx);
    expect(await blocked()).toBeUndefined();
  });
});

describe("pagos que nadie avisó", () => {
  const walletOrder = async () => {
    const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string; totalMinor: number }; trackingToken: string };
    const pref = await req("POST", `/v1/public/orders/${order.id}/wallet-preference`, { headers: { "x-order-token": trackingToken, "idempotency-key": `pref-${++seq}-${Date.now()}` } });
    expect(pref.statusCode).toBe(200);
    return order;
  };
  /** Pagó en Mercado Pago, cerró la app y el aviso nunca llegó. */
  const paidSilently = (order: { id: string; totalMinor: number }) => {
    const id = String(++fake.state.seq);
    fake.state.payments.set(id, { id, status: "approved", statusDetail: null, externalReference: order.id, transactionAmount: order.totalMinor / 100 });
    return id;
  };
  const orderRow = async (id: string) => (await ctx.db.select().from(orders).where(eq(orders.id, id)))[0]!;
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

  it("se encuentra el pago y el pedido pasa al comercio antes de vencer", async () => {
    const order = await walletOrder();
    paidSilently(order);
    await reconcilePayments(ctx.db, paymentsCtx, later(2));
    expect(await orderRow(order.id)).toMatchObject({ status: "PLACED", paymentStatus: "APPROVED" });
  });

  it("si se encuentra con el pedido ya vencido, se devuelve la plata", async () => {
    const order = await walletOrder();
    await expireUnpaidOrders(ctx.db, new Date(Date.now() + UNPAID_ORDER_TTL_MS + 1000));
    const providerId = paidSilently(order);
    await reconcilePayments(ctx.db, paymentsCtx, later(40));
    expect(await orderRow(order.id)).toMatchObject({ status: "EXPIRED", paymentStatus: "REFUND_PENDING" });
    await processRefunds(ctx.db, paymentsCtx, later(41));
    expect(fake.calls.refund.filter((r) => r.id === providerId)).toHaveLength(1);
  });

  it("sin pago no cambia nada, y no vuelve a preguntar hasta el minuto siguiente", async () => {
    const order = await walletOrder();
    const original = fake.gateway.searchPayments;
    let asked = 0;
    fake.gateway.searchPayments = async (token, reference) => {
      if (reference === order.id) asked++;
      return original(token, reference);
    };
    const now = later(2);
    await reconcilePayments(ctx.db, paymentsCtx, now);
    await reconcilePayments(ctx.db, paymentsCtx, new Date(now.getTime() + 30_000));
    expect(asked).toBe(1);
    await reconcilePayments(ctx.db, paymentsCtx, new Date(now.getTime() + 61_000));
    fake.gateway.searchPayments = original;
    expect(asked).toBe(2);
    expect((await orderRow(order.id)).status).toBe("PENDING_PAYMENT");
  });

  it("si Mercado Pago no contesta por un pedido, sigue con los demás y lo reintenta después", async () => {
    const stuck = await walletOrder();
    const fine = await walletOrder();
    paidSilently(stuck);
    paidSilently(fine);
    const original = fake.gateway.searchPayments;
    fake.gateway.searchPayments = async (token, reference) => {
      if (reference === stuck.id) throw new GatewayError("timeout", null, false);
      return original(token, reference);
    };
    const failed: string[] = [];
    await reconcilePayments(ctx.db, paymentsCtx, later(2), (_err, orderId) => failed.push(orderId));
    fake.gateway.searchPayments = original;
    expect(failed).toEqual([stuck.id]);
    expect((await orderRow(stuck.id)).status).toBe("PENDING_PAYMENT");
    expect((await orderRow(fine.id)).status).toBe("PLACED");
    await reconcilePayments(ctx.db, paymentsCtx, later(4));
    expect((await orderRow(stuck.id)).status).toBe("PLACED");
  });
});

describe("token del comercio", () => {
  const account = async () => (await ctx.db.select().from(merchantMpAccounts).where(eq(merchantMpAccounts.merchantId, merchantId)))[0]!;
  const expiresIn = (ms: number) =>
    ctx.db.update(merchantMpAccounts).set({ expiresAt: new Date(Date.now() + ms) }).where(eq(merchantMpAccounts.merchantId, merchantId));
  const offersCard = async () => (await req("GET", "/v1/public/merchants/kiosco-tarjeta")).json().merchant.payment.card as boolean;
  const withRefreshError = async <T>(error: GatewayError, run: () => Promise<T>) => {
    const original = fake.gateway.refresh;
    fake.gateway.refresh = async () => {
      throw error;
    };
    try {
      return await run();
    } finally {
      fake.gateway.refresh = original;
    }
  };

  it.each([
    ["no contesta", new GatewayError("timeout", null, false)],
    ["está caído", new GatewayError("503", 503, false)],
    ["limita los pedidos", new GatewayError("too many requests", 429, true)],
    ["rechaza las credenciales de Voyya", new GatewayError("invalid client_id or client_secret", 400, true)],
  ])("si Mercado Pago %s al renovar, se cobra con el permiso vigente y el comercio sigue conectado", async (_case, error) => {
    await expiresIn(86_400_000);
    await withRefreshError(error, paidOrder);
    expect((await account()).status).toBe("CONNECTED");
    expect(await offersCard()).toBe(true);
  });

  it("con el permiso vencido y sin respuesta no se cobra, pero el comercio no queda desconectado", async () => {
    const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string }; trackingToken: string };
    await expiresIn(-1000);
    const res = await withRefreshError(new GatewayError("timeout", null, false), () => pay(order.id, trackingToken));
    expect(res.json().error.details.reason).toBe("MP_UNAVAILABLE");
    expect((await account()).status).toBe("CONNECTED");
    expect((await pay(order.id, trackingToken)).json().status).toBe("APPROVED");
  });

  it("se renueva solo aunque el comercio no venda con tarjeta", async () => {
    await expiresIn(86_400_000);
    const before = fake.calls.refresh;
    expect(await renewSellerTokens(ctx.db, paymentsCtx)).toBe(1);
    expect(fake.calls.refresh).toBe(before + 1);
    expect((await account()).expiresAt.getTime()).toBeGreaterThan(Date.now() + 100 * 86_400_000);
    expect(await renewSellerTokens(ctx.db, paymentsCtx)).toBe(0);
  });

  it("se renueva cuando está por vencer y se guardan los dos tokens nuevos", async () => {
    await ctx.db.update(merchantMpAccounts).set({ expiresAt: new Date(Date.now() + 86_400_000) }).where(eq(merchantMpAccounts.merchantId, merchantId));
    const before = fake.calls.refresh;
    await paidOrder();
    expect(fake.calls.refresh).toBe(before + 1);
    expect(fake.calls.create.at(-1)!.token).toBe("seller-token-renewed");
    const [row] = await ctx.db.select().from(merchantMpAccounts).where(eq(merchantMpAccounts.merchantId, merchantId));
    expect(box.open(row!.refreshTokenEnc)).toBe("refresh-renewed");
  });

  it("si otra máquina renueva el permiso a la vez, el rechazo de la segunda no desconecta al comercio", async () => {
    await expiresIn(86_400_000);
    const renewed = { refreshTokenEnc: box.seal("refresh-otra"), accessTokenEnc: box.seal("seller-token-otra"), expiresAt: new Date(Date.now() + 180 * 86_400_000) };
    const original = fake.gateway.refresh;
    fake.gateway.refresh = async () => {
      setTimeout(() => void ctx.db.update(merchantMpAccounts).set(renewed).where(eq(merchantMpAccounts.merchantId, merchantId)).execute(), 300);
      throw new GatewayError("invalid_grant", 400, true);
    };
    await paidOrder().finally(() => (fake.gateway.refresh = original));
    expect((await account()).status).toBe("CONNECTED");
    expect(fake.calls.create.at(-1)!.token).toBe("seller-token-otra");
  });

  it("si el comercio quitó el permiso, tiene que volver a conectarse", async () => {
    const { order, trackingToken } = (await cardOrder()).json() as { order: { id: string }; trackingToken: string };
    await expiresIn(86_400_000);
    const res = await withRefreshError(new GatewayError("invalid_grant", 400, true), () => pay(order.id, trackingToken));
    expect(res.json().error.details.reason).toBe("MP_NEEDS_REAUTH");
    expect((await account()).status).toBe("NEEDS_REAUTH");
    expect(await offersCard()).toBe(false);
    await connect();
    expect(await offersCard()).toBe(true);
  });

  it("desconectar deja de ofrecer tarjeta", async () => {
    expect((await req("DELETE", `/v1/merchants/${merchantId}/mercadopago`, { token: owner })).json().connected).toBe(false);
    expect((await req("GET", "/v1/public/merchants/kiosco-tarjeta")).json().merchant.payment.card).toBe(false);
  });
});
