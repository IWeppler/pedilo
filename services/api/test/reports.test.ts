import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { eq } from "drizzle-orm";

import { adBanners, adBannerStats } from "../src/modules/ads/schema";
import { orderEvents, orders } from "../src/modules/orders/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
/** Cliente registrado: solo así se puede pedir (ADR 0026). */
let buyer: string;
let admin: string;
let owner: string;
let stranger: string;
let merchantId: string;
let branchId: string;
let pizzaId: string;
let cityId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

let keySeq = 0;
/** Pedido de `quantity` pizzas de $9.000 (retiro, efectivo). */
const order = async (quantity: number, token = buyer, extra: Body = {}) => {
  const res = await req("POST", "/v1/public/orders", {
    token,
    headers: { "idempotency-key": `reports-${++keySeq}-${Date.now()}` },
    payload: {
      merchantSlug: "la-esquina-reportes",
      branchId,
      fulfillmentType: "PICKUP",
      items: [{ productId: pizzaId, modifiers: [], quantity }],
      ...extra,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json().order.id as string;
};

const transition = (orderId: string, to: string, reason?: string) =>
  req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to, ...(reason && { reason }) } });

const complete = async (orderId: string) => {
  for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) expect((await transition(orderId, to)).statusCode).toBe(200);
};

const earnings = (days = 7, token = owner) => req("GET", `/v1/merchants/${merchantId}/reports/earnings?days=${days}`, { token });

beforeAll(async () => {
  ctx = await createTestContext();
  buyer = await ctx.customerToken();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  stranger = (await ctx.tokenFor()).token;

  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (
    await req("POST", "/v1/admin/categories", {
      token: admin,
      payload: { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" },
    })
  ).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "La Esquina Reportes", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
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
  pizzaId = (
    await req("POST", `/v1/merchants/${merchantId}/menu/products`, {
      token: owner,
      payload: { name: "Muzzarella", priceMinor: 900000, variants: [], modifierGroups: [] },
    })
  ).json().id;
});
afterAll(() => ctx.close());

describe("reporte de ganancias", () => {
  it("sin pedidos: período con todos los días en cero", async () => {
    const res = await earnings(7);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.days).toHaveLength(7);
    expect(body.days.at(-1).date).toBe(body.to);
    expect(body.totals).toMatchObject({ orders: 0, salesMinor: 0, netMinor: 0, averageTicketMinor: null });
  });

  it("cuenta solo pedidos completados: ventas, comisión, neto y acumulado del día", async () => {
    await complete(await order(1)); // $9.000
    await complete(await order(2)); // $18.000
    const rejected = await order(1);
    expect((await transition(rejected, "REJECTED", "Sin stock")).statusCode).toBe(200);
    await order(3); // queda esperando: no cuenta

    const body = (await earnings(7)).json();
    expect(body.totals.orders).toBe(2);
    expect(body.totals.salesMinor).toBe(2_700_000);
    expect(body.totals.commissionMinor).toBeGreaterThan(0);
    expect(body.totals.netMinor).toBe(body.totals.salesMinor - body.totals.commissionMinor - body.totals.refundsMinor);
    expect(body.totals.averageTicketMinor).toBe(1_350_000);
    expect(body.salesByPaymentMethod.CASH).toBe(2_700_000);

    const today = body.days.at(-1);
    expect(today).toMatchObject({ orders: 2, salesMinor: 2_700_000 });
    expect(today.cumulativeNetMinor).toBe(body.totals.netMinor);
    expect(body.previous.orders).toBe(0);
  });

  it("solo los miembros del comercio ven el reporte", async () => {
    // Igual que el resto del módulo de comercios: a un extraño no se le confirma que el comercio existe.
    expect((await earnings(7, stranger)).statusCode).toBe(404);
  });

  it("valida el rango de días", async () => {
    expect((await earnings(0)).statusCode).toBe(400);
    expect((await earnings(400)).statusCode).toBe(400);
  });
});

describe("métricas de ventas del admin", () => {
  const sales = (query = "", token = admin) => req("GET", `/v1/admin/reports/sales${query}`, { token });

  it("totales, rubro y comercio con ticket promedio sobre el subtotal", async () => {
    // Los pedidos completados del bloque anterior: $9.000 y $18.000 (uno rechazado y uno esperando no cuentan).
    const res = await sales();
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totals).toEqual({ orders: 2, salesMinor: 2_700_000, averageTicketMinor: 1_350_000 });
    expect(body.previous).toMatchObject({ orders: 0, salesMinor: 0, averageTicketMinor: null });
    expect(body.byCategory).toEqual([
      expect.objectContaining({ name: "Gastronomía", merchants: 1, orders: 2, salesMinor: 2_700_000, averageTicketMinor: 1_350_000 }),
    ]);
    expect(body.byMerchant).toEqual([
      expect.objectContaining({ merchantId, name: "La Esquina Reportes", categoryName: "Gastronomía", orders: 2, averageTicketMinor: 1_350_000 }),
    ]);
  });

  it("filtra por ciudad y por fechas", async () => {
    const other = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Ceres", province: "Santa Fe" } })).json().id;
    expect((await sales(`?cityId=${other}`)).json().totals.orders).toBe(0);
    expect((await sales(`?cityId=${cityId}`)).json().totals.orders).toBe(2);
    expect((await sales("?from=2020-01-01&to=2020-01-31")).json().totals.orders).toBe(0);
  });

  it("impresiones, clics y CTR de los banners", async () => {
    const today = (await sales()).json().to as string;
    const [banner] = await ctx.db
      .insert(adBanners)
      .values({ merchantId, cityId, title: "2x1 en pizzas", startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000) })
      .returning({ id: adBanners.id });
    await ctx.db.insert(adBannerStats).values({ bannerId: banner!.id, day: today, impressions: 200, clicks: 10 });

    const { banners } = (await sales()).json();
    expect(banners).toMatchObject({ impressions: 200, clicks: 10, ctr: 0.05 });
    expect(banners.items).toEqual([
      expect.objectContaining({ id: banner!.id, title: "2x1 en pizzas", merchantName: "La Esquina Reportes", ctr: 0.05, orders: 0 }),
    ]);
  });

  it("solo para admins y con fechas válidas", async () => {
    expect((await sales("", owner)).statusCode).toBe(403);
    expect((await sales("?from=2026-02-01&to=2026-01-01")).statusCode).toBe(400);
    expect((await sales("?from=2024-01-01&to=2026-01-01")).statusCode).toBe(400);
    expect((await sales("?from=ayer")).statusCode).toBe(400);
  });
});

describe("métricas de clientes y de operación del admin", () => {
  const get = (path: string, query = "", token = admin) => req("GET", `/v1/admin/reports/${path}${query}`, { token });

  it("operación: resultados, tiempos y comercio", async () => {
    // Del bloque de ganancias: 2 completados, 1 rechazado y 1 esperando, todos del mismo cliente.
    const res = await get("operations");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.outcomes).toMatchObject({ placed: 4, accepted: 2, completed: 2, rejected: 1, cancelled: 0, expired: 0, inProgress: 1 });
    expect(body.times.acceptance.count).toBe(2);
    expect(body.times.preparation.count).toBe(2);
    expect(body.times.delivery.count).toBe(0); // todos retiros
    expect(body.times.acceptance.median).toBeGreaterThanOrEqual(0);
    expect(body.claims).toEqual({ orders: 0, rate: 0 });
    expect(body.ratings).toEqual({ count: 0, average: null });
    expect(body.bySchedule).toEqual([
      { kind: "IMMEDIATE", placed: 4, completed: 2, cancelledOrRejected: 1, averageTicketMinor: 1_350_000 },
      { kind: "SCHEDULED", placed: 0, completed: 0, cancelledOrRejected: 0, averageTicketMinor: null },
    ]);
    expect(body.byMerchant).toEqual([expect.objectContaining({ merchantId, placed: 4, acceptanceRate: 0.5, lostRate: 0.25, expired: 0 })]);
  });

  it("clientes: activos, nuevos, frecuencia, horarios y rubro", async () => {
    const body = (await get("customers")).json();
    expect(body).toMatchObject({
      activeCustomers: 1,
      newCustomers: 1,
      returningCustomers: 0,
      orders: 2,
      ordersPerCustomer: 2,
      medianDaysBetweenOrders: 0,
      registered: { customers: 1, orders: 2 },
      guests: { customers: 0, orders: 0 },
    });
    expect(body.frequency.find((f: { label: string }) => f.label === "2 pedidos").customers).toBe(1);
    expect(body.heatmap.reduce((s: number, h: { orders: number }) => s + h.orders, 0)).toBe(2);
    expect(body.byCategory).toEqual([{ name: "Gastronomía", customers: 1, orders: 2, ordersPerCustomer: 2 }]);
    // El primer pedido es de hoy: todavía no cumplió ningún plazo de retención.
    expect(body.cohorts.at(-1).retention[0]).toEqual({ days: 30, eligible: 0, rate: null });
  });

  it("retención: un cliente que volvió a los 5 días cuenta a 30 días", async () => {
    const other = await ctx.customerToken();
    const first = await order(1, other);
    await complete(first);
    const second = await order(1, other);
    await complete(second);
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    await ctx.db.update(orderEvents).set({ createdAt: ago(40) }).where(eq(orderEvents.orderId, first));
    await ctx.db.update(orderEvents).set({ createdAt: ago(35) }).where(eq(orderEvents.orderId, second));

    const { to } = (await get("customers")).json();
    const from = new Date(ago(60)).toISOString().slice(0, 10);
    const body = (await get("customers", `?from=${from}&to=${to}`)).json();
    const cohort = body.cohorts.find((c: { customers: number; month: string }) => c.month === ago(40).toISOString().slice(0, 7));
    expect(cohort.customers).toBe(1);
    expect(cohort.retention).toEqual([
      { days: 30, eligible: 1, rate: 1 },
      { days: 60, eligible: 0, rate: null },
      { days: 90, eligible: 0, rate: null },
    ]);
    expect(body.medianDaysBetweenOrders).toBe(2.5); // saltos de 0 días (el comprador de hoy) y de 5 (el que volvió)
  });

  it("solo para admins", async () => {
    expect((await get("customers", "", owner)).statusCode).toBe(403);
    expect((await get("operations", "", owner)).statusCode).toBe(403);
  });
});

describe("origen de los pedidos: banners y ofertas de la home (ADR 0050)", () => {
  const sales = () => req("GET", "/v1/admin/reports/sales", { token: admin });
  const sourceOf = async (orderId: string) =>
    (await ctx.db.select({ kind: orders.sourceKind, id: orders.sourceId }).from(orders).where(eq(orders.id, orderId)))[0];
  let bannerId: string;

  beforeAll(async () => {
    [{ id: bannerId }] = (await ctx.db
      .insert(adBanners)
      .values({ merchantId, cityId, title: "Pizza los martes", startsAt: new Date(Date.now() - 86_400_000), endsAt: new Date(Date.now() + 86_400_000) })
      .returning({ id: adBanners.id })) as [{ id: string }];
  });

  it("guarda el banner de origen y le atribuye la venta cuando se completa", async () => {
    const before = (await sales()).json().banners.items.find((b: { id: string }) => b.id === bannerId)?.orders ?? 0;
    const id = await order(2, buyer, { source: { kind: "BANNER", id: bannerId } });
    expect(await sourceOf(id)).toEqual({ kind: "BANNER", id: bannerId });
    await complete(id);

    const { banners } = (await sales()).json();
    const item = banners.items.find((b: { id: string }) => b.id === bannerId);
    // Sin impresiones en el período igual aparece: llegó un pedido desde ahí.
    expect(item).toMatchObject({ title: "Pizza los martes", orders: before + 1, salesMinor: 1_800_000 });
    expect(banners.orders).toBeGreaterThanOrEqual(1);
  });

  it("un origen que no es de este comercio se ignora sin hacer fallar el pedido", async () => {
    const ajeno = await order(1, buyer, { source: { kind: "BANNER", id: "00000000-0000-4000-8000-000000000000" } });
    expect(await sourceOf(ajeno)).toEqual({ kind: null, id: null });
  });

  it("ofertas: cuenta impresiones y clics, y atribuye el pedido", async () => {
    const offerId = (
      await req("POST", `/v1/merchants/${merchantId}/promotions`, {
        token: owner,
        payload: { kind: "OFFER", title: "10% en todo", discountType: "PERCENT", value: 10 },
      })
    ).json().id as string;
    for (const kind of ["impression", "impression", "impression", "impression", "click"]) {
      expect((await req("POST", `/v1/public/offers/${offerId}/events`, { payload: { kind } })).statusCode).toBe(204);
    }
    // Una oferta que no existe no rompe nada.
    expect((await req("POST", "/v1/public/offers/00000000-0000-4000-8000-000000000000/events", { payload: { kind: "click" } })).statusCode).toBe(204);

    const id = await order(1, buyer, { source: { kind: "OFFER", id: offerId } });
    await complete(id);

    const { offers } = (await sales()).json();
    expect(offers.items).toEqual([
      expect.objectContaining({ id: offerId, title: "10% en todo", impressions: 4, clicks: 1, ctr: 0.25, orders: 1, salesMinor: 900_000, conversion: 1 }),
    ]);
  });

  it("un cupón no cuenta como oferta de la home", async () => {
    const couponId = (
      await req("POST", `/v1/merchants/${merchantId}/promotions`, {
        token: owner,
        payload: { kind: "COUPON", code: "HOLA", title: "Cupón", discountType: "PERCENT", value: 5 },
      })
    ).json().id as string;
    const id = await order(1, buyer, { source: { kind: "OFFER", id: couponId } });
    expect(await sourceOf(id)).toEqual({ kind: null, id: null });
  });
});

describe("reportes del panel de comercios", () => {
  const mine = (path: string, token = owner) => req("GET", `/v1/merchants/${merchantId}/reports/${path}`, { token });

  it("ventas: cierran con las del admin (hay un solo comercio) y separan medio de pago y entrega", async () => {
    const admin_ = (await req("GET", "/v1/admin/reports/sales", { token: admin })).json();
    const res = await mine("sales");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totals).toEqual(admin_.totals);
    expect(body.days.reduce((s: number, d: { orders: number }) => s + d.orders, 0)).toBe(body.totals.orders);
    const cash = body.byPaymentMethod.find((p: { method: string }) => p.method === "CASH");
    expect(cash.salesMinor).toBe(body.totals.salesMinor); // todos los pedidos del test son en efectivo
    expect(body.byFulfillment.find((f: { type: string }) => f.type === "PICKUP").orders).toBe(body.totals.orders);
    expect(body.lost.rejected).toBe(1);
  });

  it("productos: unidades y facturación por producto y sección", async () => {
    const sales = (await mine("sales")).json();
    const body = (await mine("products")).json();
    expect(body.products).toEqual([expect.objectContaining({ productId: pizzaId, name: "Muzzarella", orders: sales.totals.orders })]);
    expect(body.products[0].salesMinor).toBe(sales.totals.salesMinor);
    expect(body.products[0].units).toBe(sales.totals.salesMinor / 900_000);
    expect(body.sections).toEqual([expect.objectContaining({ name: "Sin sección", units: body.products[0].units })]);
    expect(body.unsold).toEqual([]);
    expect(body.trend.products[0].units.reduce((a: number, b: number) => a + b, 0)).toBe(body.products[0].units);
  });

  it("clientes, publicidad y promociones, y calidad", async () => {
    const customers = (await mine("customers")).json();
    expect(customers.activeCustomers).toBeGreaterThan(0);
    expect(customers.repeatCustomers).toBeGreaterThan(0);

    const marketing = (await mine("marketing")).json();
    expect(marketing.banners.orders).toBeGreaterThanOrEqual(1);
    expect(marketing.offers.items[0]).toMatchObject({ title: "10% en todo", orders: 1 });
    const offer = marketing.promotions.items.find((p: { title: string }) => p.title === "10% en todo");
    expect(offer).toMatchObject({ paidBy: "MERCHANT", coupon: null });
    expect(offer.uses).toBeGreaterThanOrEqual(1);
    expect(marketing.promotions.merchantDiscountMinor).toBeGreaterThan(0);

    const quality = (await mine("quality")).json();
    expect(quality.outcomes.placed).toBeGreaterThan(quality.outcomes.completed);
  });

  it("un extraño no ve los reportes del comercio", async () => {
    for (const path of ["sales", "products", "customers", "marketing", "quality"]) expect((await mine(path, stranger)).statusCode).toBe(404);
  });
});
