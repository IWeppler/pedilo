import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bearer, createTestContext, type TestContext } from "./helpers";

/** Promociones del comercio (ADR 0030): ofertas automáticas y cupones con código. */

let ctx: TestContext;
let admin: string;
let owner: string;
let merchantId: string;
let cityId: string;
let branchId: string;
let pizza: string; // $9.000
let coca: string; // $1.500
let seq = 0;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "PATCH", url: string, opts: { token?: string; payload?: Body; headers?: Record<string, string> } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(opts.token && bearer(opts.token)), ...opts.headers },
    ...(opts.payload !== undefined && { payload: opts.payload }),
  });

const promo = (payload: Body, token = owner) => req("POST", `/v1/merchants/${merchantId}/promotions`, { token, payload });
const orderBody = (items: Array<[string, number]>, couponCode?: string) => ({
  merchantSlug: "pizzeria-promo",
  branchId,
  fulfillmentType: "PICKUP",
  items: items.map(([productId, quantity]) => ({ productId, modifiers: [], quantity })),
  ...(couponCode && { couponCode }),
});
const placeOrder = (token: string, items: Array<[string, number]>, couponCode?: string) =>
  req("POST", "/v1/public/orders", { token, headers: { "idempotency-key": `promo-${++seq}-${Date.now()}` }, payload: orderBody(items, couponCode) });
// Cada cliente con su número: las promos con límite cuentan también por teléfono (ADR 0077).
let phoneSeq = 0;
const newCustomer = (phone = `3491 ${String(600_000 + ++phoneSeq)}`) => ctx.customerToken({ phone });
const quote = (token: string, items: Array<[string, number]>, couponCode?: string) =>
  req("POST", "/v1/public/orders/quote", { token, payload: orderBody(items, couponCode) });

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Pizzería Promo", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: false },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
  const product = async (name: string, priceMinor: number) =>
    (await req("POST", `/v1/merchants/${merchantId}/menu/products`, { token: owner, payload: { name, priceMinor, variants: [], modifierGroups: [] } })).json()
      .id as string;
  pizza = await product("Muzzarella", 900_000);
  coca = await product("Coca 1,5 L", 150_000);
});
afterAll(() => ctx.close());

describe("promociones del comercio (ADR 0030)", () => {
  let offerId: string;

  it("el dueño crea ofertas y cupones; valida y normaliza", async () => {
    const offer = await promo({ kind: "OFFER", title: "20% en pizzas", discountType: "PERCENT", value: 20, productIds: [pizza] });
    expect(offer.statusCode).toBe(201);
    offerId = offer.json().id;
    expect(offer.json()).toMatchObject({ label: "20% off", productIds: [pizza], live: true, code: null, perCustomerLimit: null });

    const coupon = await promo({ kind: "COUPON", code: " bienvenida 30 ", title: "Bienvenida", discountType: "PERCENT", value: 30 });
    expect(coupon.json()).toMatchObject({ code: "BIENVENIDA30", perCustomerLimit: 1, productIds: null });

    expect((await promo({ kind: "COUPON", code: "BIENVENIDA30", title: "Otra", discountType: "FIXED", value: 100_000 })).json().error.details.reason).toBe(
      "CODE_TAKEN",
    );
    expect((await promo({ kind: "OFFER", title: "Mucho", discountType: "PERCENT", value: 95 })).statusCode).toBe(400);
    expect((await promo({ kind: "COUPON", code: "x", title: "Corto", discountType: "PERCENT", value: 10 })).statusCode).toBe(400);
    expect((await promo({ kind: "OFFER", title: "Ajeno", discountType: "PERCENT", value: 10, productIds: ["00000000-0000-4000-8000-000000000000"] })).statusCode).toBe(400);
    // Otro usuario: el comercio no existe para él.
    expect((await promo({ kind: "OFFER", title: "Intruso", discountType: "PERCENT", value: 10 }, (await ctx.tokenFor()).token)).statusCode).toBe(404);

    const list = (await req("GET", `/v1/merchants/${merchantId}/promotions`, { token: owner })).json() as Array<{ title: string }>;
    expect(list.map((p) => p.title)).toEqual(["Bienvenida", "20% en pizzas"]);
  });

  it("la app ve las ofertas (nunca los cupones)", async () => {
    const menu = (await req("GET", "/v1/public/merchants/pizzeria-promo")).json();
    expect(menu.offers.map((o: { title: string }) => o.title)).toEqual(["20% en pizzas"]);
    const list = (await req("GET", "/v1/public/cities/tostado/merchants")).json() as Array<{ offer: { label: string } | null }>;
    expect(list[0]!.offer).toMatchObject({ label: "20% off" });
    const banner = (await req("GET", "/v1/public/cities/tostado/offers")).json();
    expect(banner).toEqual([expect.objectContaining({ merchant: expect.objectContaining({ slug: "pizzeria-promo" }), offer: expect.objectContaining({ title: "20% en pizzas" }) })]);
    expect(JSON.stringify([menu, list, banner])).not.toContain("BIENVENIDA30");
  });

  it("el pedido lleva la oferta y descuenta el importe del total", async () => {
    const buyer = await newCustomer();
    const res = await placeOrder(buyer, [[pizza, 2], [coca, 1]]);
    expect(res.statusCode).toBe(201);
    // 20% de $18.000 en pizzas = $3.600. Total = 19.500 − 3.600.
    expect(res.json().order).toMatchObject({
      subtotalMinor: 1_950_000,
      discountMinor: 360_000,
      totalMinor: 1_590_000,
      promotion: { title: "20% en pizzas", label: "20% off", code: null },
    });
    const orders = (await req("GET", `/v1/merchants/${merchantId}/orders?scope=active`, { token: owner })).json() as Array<{
      id: string;
      commission: unknown;
    }>;
    expect(orders.find((o) => o.id === res.json().order.id)!.commission).toBeNull();
  });

  it("cotización: cupón mejor, cupón peor que la oferta y cupones que no sirven", async () => {
    const buyer = await newCustomer();
    // Sin cupón: la oferta.
    expect((await quote(buyer, [[pizza, 1]])).json()).toMatchObject({ discountMinor: 180_000, promotion: { title: "20% en pizzas" }, couponError: null });
    // El cupón del 30% descuenta más.
    expect((await quote(buyer, [[pizza, 1]], "bienvenida30")).json()).toMatchObject({
      discountMinor: 270_000,
      totalMinor: 630_000,
      promotion: { code: "BIENVENIDA30" },
      couponOutdone: false,
    });
    // Un cupón de $1.000 es peor que el 20%: queda la oferta y se avisa.
    await promo({ kind: "COUPON", code: "MIL", title: "Mil pesos", discountType: "FIXED", value: 100_000 });
    expect((await quote(buyer, [[pizza, 1]], "MIL")).json()).toMatchObject({ discountMinor: 180_000, couponOutdone: true, promotion: { code: null } });
    // Inexistente, mínimo no alcanzado, vencido.
    expect((await quote(buyer, [[pizza, 1]], "NOEXISTE")).json().couponError).toMatchObject({ reason: "COUPON_INVALID" });
    await promo({ kind: "COUPON", code: "GRANDE", title: "Pedido grande", discountType: "FIXED", value: 500_000, minSubtotalMinor: 3_000_000 });
    expect((await quote(buyer, [[pizza, 1]], "GRANDE")).json().couponError).toMatchObject({ reason: "COUPON_MIN_NOT_MET" });
    await promo({
      kind: "COUPON",
      code: "VIEJO",
      title: "Vencido",
      discountType: "PERCENT",
      value: 50,
      startsAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect((await quote(buyer, [[pizza, 1]], "VIEJO")).json().couponError).toMatchObject({ reason: "COUPON_EXPIRED" });
    // Al pedir, un cupón que no sirve corta (409); la cotización no.
    expect((await placeOrder(buyer, [[pizza, 1]], "NOEXISTE")).json().error.details.reason).toBe("COUPON_INVALID");
  });

  it("un uso por cliente; si el pedido no sigue, vuelve al cupo", async () => {
    const buyer = await newCustomer();
    const first = await placeOrder(buyer, [[coca, 2]], "BIENVENIDA30");
    expect(first.json().order).toMatchObject({ discountMinor: 90_000, promotion: { code: "BIENVENIDA30" } });
    expect((await placeOrder(buyer, [[coca, 2]], "BIENVENIDA30")).json().error.details.reason).toBe("COUPON_ALREADY_USED");
    // El comercio lo rechaza: el cupón se puede volver a usar.
    const reject = await req("POST", `/v1/merchants/${merchantId}/orders/${first.json().order.id}/transition`, {
      token: owner,
      payload: { to: "REJECTED", reason: "Sin stock" },
    });
    expect(reject.statusCode).toBe(200);
    expect((await placeOrder(buyer, [[coca, 2]], "BIENVENIDA30")).statusCode).toBe(201);
  });

  it("cupo total: dos pedidos simultáneos con el último uso, entra uno solo", async () => {
    await promo({ kind: "COUPON", code: "UNICO", title: "Uno solo", discountType: "FIXED", value: 50_000, maxRedemptions: 1, perCustomerLimit: null });
    const [a, b] = await Promise.all([
      placeOrder(await newCustomer(), [[coca, 1]], "UNICO"),
      placeOrder(await newCustomer(), [[coca, 1]], "UNICO"),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    const lost = a.statusCode === 409 ? a : b;
    expect(lost.json().error.details.reason).toBe("COUPON_EXHAUSTED");
    const list = (await req("GET", `/v1/merchants/${merchantId}/promotions`, { token: owner })).json() as Array<{ code: string | null; redemptionsCount: number; live: boolean }>;
    expect(list.find((p) => p.code === "UNICO")).toMatchObject({ redemptionsCount: 1, live: false });
  });

  it("pausar la oferta la saca de la app y de los pedidos", async () => {
    const res = await req("PUT", `/v1/merchants/${merchantId}/promotions/${offerId}`, {
      token: owner,
      payload: { kind: "OFFER", title: "20% en pizzas", discountType: "PERCENT", value: 20, productIds: [pizza], active: false },
    });
    expect(res.json()).toMatchObject({ active: false, live: false });
    expect((await req("GET", "/v1/public/merchants/pizzeria-promo")).json().offers).toEqual([]);
    const order = await placeOrder(await newCustomer(), [[pizza, 1]]);
    expect(order.json().order).toMatchObject({ discountMinor: 0, promotion: null, totalMinor: 900_000 });
    // No se puede cambiar una oferta por un cupón.
    const kind = await req("PUT", `/v1/merchants/${merchantId}/promotions/${offerId}`, {
      token: owner,
      payload: { kind: "COUPON", code: "CAMBIO", title: "x", discountType: "PERCENT", value: 20 },
    });
    expect(kind.statusCode).toBe(400);
  });
});

describe("N×M: 2x1, 3x2 (ADR 0045)", () => {
  it("valida, se publica como «2x1» y descuenta la unidad más barata de cada par", async () => {
    const nxm = (value: number, payQuantity?: number) =>
      promo({ kind: "OFFER", title: "2x1 en gaseosas", discountType: "NXM", value, ...(payQuantity !== undefined && { payQuantity }), productIds: [coca] });
    expect((await nxm(2)).statusCode).toBe(400);
    expect((await nxm(3, 3)).statusCode).toBe(400);
    expect((await nxm(11, 1)).statusCode).toBe(400);

    const created = await nxm(2, 1);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ discountType: "NXM", value: 2, payQuantity: 1, label: "2x1", live: true });
    const menu = (await req("GET", "/v1/public/merchants/pizzeria-promo")).json();
    expect(menu.offers[0]).toMatchObject({ label: "2x1", payQuantity: 1 });

    // 3 gaseosas y una pizza: un par completo de gaseosas → una gratis ($1.500); la pizza no entra.
    const res = await placeOrder(await newCustomer(), [[coca, 3], [pizza, 1]]);
    expect(res.statusCode).toBe(201);
    expect(res.json().order).toMatchObject({ discountMinor: 150_000, promotion: { label: "2x1" }, totalMinor: 900_000 + 450_000 - 150_000 });
    // Una sola gaseosa: no aplica.
    expect((await placeOrder(await newCustomer(), [[coca, 1]])).json().order).toMatchObject({ discountMinor: 0, promotion: null });
  });
});

describe("promos de Voyya (ADR 0047)", () => {
  const platform = (payload: Body) => req("POST", "/v1/admin/platform-promotions", { token: admin, payload });
  const pause = (id: string, payload: Body) => req("PUT", `/v1/admin/platform-promotions/${id}`, { token: admin, payload: { ...payload, active: false } });
  const transition = (orderId: string, to: string) =>
    req("POST", `/v1/merchants/${merchantId}/orders/${orderId}/transition`, { token: owner, payload: { to } });
  const balance = async () => (await req("GET", `/v1/merchants/${merchantId}/billing`, { token: owner })).json().balanceMinor as number;

  it("solo el admin las crea; el código es único", async () => {
    expect((await req("POST", "/v1/admin/platform-promotions", { token: owner, payload: { kind: "AUTO", title: "x", benefit: "PERCENT", value: 10 } })).statusCode).toBe(403);
    const body = { kind: "COUPON", code: "pedilo10", title: "Campaña", benefit: "PERCENT", value: 10, cityIds: [cityId] };
    expect((await platform(body)).statusCode).toBe(201);
    expect((await platform(body)).json().error.details.reason).toBe("CODE_TAKEN");
    expect((await platform({ kind: "AUTO", title: "Mucho", benefit: "PERCENT", value: 95 })).statusCode).toBe(400);
  });

  it("bienvenida: se suma a la oferta del comercio, solo en el primer pedido, y se acredita al completarse", async () => {
    const welcome = (await platform({ kind: "WELCOME", title: "Bienvenida Voyya", benefit: "FIXED", value: 100_000 })).json();
    expect(welcome).toMatchObject({ label: "$ 1.000 off", perCustomerLimit: 1, live: true });
    const offer = (await promo({ kind: "OFFER", title: "10% en todo", discountType: "PERCENT", value: 10 })).json();

    const customer = await newCustomer();
    const q = (await quote(customer, [[pizza, 1]])).json();
    expect(q).toMatchObject({
      subtotalMinor: 900_000,
      discountMinor: 90_000,
      platformDiscountMinor: 100_000,
      totalMinor: 710_000,
      platformPromotion: { title: "Bienvenida Voyya", label: "$ 1.000 off" },
    });

    const before = await balance();
    const placedRes = await placeOrder(customer, [[pizza, 1]]);
    expect(placedRes.statusCode, placedRes.body).toBe(201);
    const placed = placedRes.json().order;
    expect(placed).toMatchObject({ discountMinor: 90_000, platformDiscountMinor: 100_000, totalMinor: 710_000 });
    // Segundo pedido: ya no es el primero.
    expect((await quote(customer, [[pizza, 1]])).json()).toMatchObject({ platformDiscountMinor: 0, platformPromotion: null });

    for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) expect((await transition(placed.id, to)).statusCode).toBe(200);
    // Al completarse se acredita el descuento de $1.000 financiado por VoyYa.
    expect((await balance()) - before).toBe(-100_000);

    await pause(welcome.id, { kind: "WELCOME", title: "Bienvenida Voyya", benefit: "FIXED", value: 100_000 });
    await req("PUT", `/v1/merchants/${merchantId}/promotions/${offer.id}`, {
      token: owner,
      payload: { kind: "OFFER", title: "10% en todo", discountType: "PERCENT", value: 10, active: false },
    });
  });

  it("bienvenida y cupón cuentan por teléfono: otra cuenta con el mismo número no los repite", async () => {
    const welcome = (await platform({ kind: "WELCOME", title: "Bienvenida 2", benefit: "FIXED", value: 50_000 })).json();
    const first = await newCustomer("3491 777-888");
    expect((await placeOrder(first, [[pizza, 1]])).json().order).toMatchObject({ platformDiscountMinor: 50_000 });
    // Cuenta nueva, mismo número escrito distinto: ni bienvenida…
    const again = await newCustomer("+54 9 3491 777888");
    expect((await quote(again, [[pizza, 1]])).json()).toMatchObject({ platformDiscountMinor: 0, platformPromotion: null });
    // …ni un cupón de un uso que ya usó ese número.
    await platform({ kind: "COUPON", code: "UNAVEZ", title: "Una vez", benefit: "PERCENT", value: 10 });
    expect((await placeOrder(first, [[pizza, 1]], "UNAVEZ")).statusCode).toBe(201);
    expect((await quote(again, [[pizza, 1]], "UNAVEZ")).json().couponError).toMatchObject({ reason: "COUPON_ALREADY_USED" });
    // Otro número sí.
    expect((await quote(await newCustomer(), [[pizza, 1]], "UNAVEZ")).json().couponError).toBeNull();
    await pause(welcome.id, { kind: "WELCOME", title: "Bienvenida 2", benefit: "FIXED", value: 50_000 });
  });

  it("cupón de Voyya: vale con el código, una vez; si el pedido se cancela vuelve el uso", async () => {
    const customer = await newCustomer();
    const q = (await quote(customer, [[pizza, 1]], "PEDILO10")).json();
    expect(q).toMatchObject({ platformDiscountMinor: 90_000, totalMinor: 810_000, platformPromotion: { code: "PEDILO10" }, couponError: null });
    const first = (await placeOrder(customer, [[pizza, 1]], "pedilo10")).json().order;
    expect(first.platformDiscountMinor).toBe(90_000);
    expect((await placeOrder(customer, [[pizza, 1]], "PEDILO10")).json().error.details.reason).toBe("COUPON_ALREADY_USED");
    await req("POST", `/v1/merchants/${merchantId}/orders/${first.id}/transition`, { token: owner, payload: { to: "REJECTED", reason: "Sin stock" } });
    expect((await placeOrder(customer, [[pizza, 1]], "PEDILO10")).statusCode).toBe(201);
  });

  it("descuento automático por ciudad; envío gratis no aplica a un retiro", async () => {
    const other = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Ceres", province: "Santa Fe" } })).json().id;
    const elsewhere = (await platform({ kind: "AUTO", title: "Finde en Ceres", benefit: "PERCENT", value: 20, cityIds: [other] })).json();
    const customer = await newCustomer();
    expect((await quote(customer, [[pizza, 1]])).json().platformDiscountMinor).toBe(0);
    const here = (await platform({ kind: "AUTO", title: "Finde en Tostado", benefit: "PERCENT", value: 20, maxDiscountMinor: 150_000, cityIds: [cityId] })).json();
    expect((await quote(customer, [[pizza, 1]])).json()).toMatchObject({ platformDiscountMinor: 150_000, platformPromotion: { title: "Finde en Tostado" } });

    await platform({ kind: "COUPON", code: "ENVIOGRATIS", title: "Envío gratis", benefit: "FREE_DELIVERY", value: 0 });
    expect((await quote(customer, [[pizza, 1]], "ENVIOGRATIS")).json().couponError).toMatchObject({ reason: "COUPON_NOT_APPLICABLE" });
    await pause(here.id, { kind: "AUTO", title: "Finde en Tostado", benefit: "PERCENT", value: 20, cityIds: [cityId] });
    await pause(elsewhere.id, { kind: "AUTO", title: "Finde en Ceres", benefit: "PERCENT", value: 20, cityIds: [other] });
    const list = (await req("GET", "/v1/admin/platform-promotions", { token: admin })).json();
    expect(list.find((p: { code: string | null }) => p.code === "PEDILO10")).toMatchObject({ redemptionsCount: 1, fundedMinor: 90_000 });
  });
});

describe("envío gratis del comercio", () => {
  let shopId: string;
  let shopBranch: string;
  let zone: string;
  let helado: string; // $6.000
  const shopPromo = (payload: Body) => req("POST", `/v1/merchants/${shopId}/promotions`, { token: owner, payload });
  const body = (fulfillmentType: "DELIVERY" | "PICKUP", couponCode?: string) => ({
    merchantSlug: "heladeria-envio",
    branchId: shopBranch,
    fulfillmentType,
    ...(fulfillmentType === "DELIVERY" && { deliveryZoneId: zone, deliveryAddress: { line: "Belgrano 456" } }),
    items: [{ productId: helado, modifiers: [], quantity: 2 }],
    ...(couponCode && { couponCode }),
  });

  beforeAll(async () => {
    const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Heladerías" } })).json().id;
    shopId = (
      await req("POST", "/v1/merchants", {
        token: owner,
        payload: { displayName: "Heladería Envío", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
      })
    ).json().id;
    shopBranch = (
      await req("POST", `/v1/merchants/${shopId}/branches`, {
        token: owner,
        payload: { name: "Centro", cityId, addressLine: "San Martín 500", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: true },
      })
    ).json().id;
    const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
    await req("PUT", `/v1/merchants/${shopId}/branches/${shopBranch}/hours`, { token: owner, payload: { ranges: allDay } });
    zone = (await req("POST", `/v1/merchants/${shopId}/branches/${shopBranch}/zones`, { token: owner, payload: { name: "Tostado", feeMinor: 120_000 } })).json().id;
    await req("POST", `/v1/merchants/${shopId}/submit`, { token: owner });
    await req("POST", `/v1/admin/merchants/${shopId}/approve`, { token: admin });
    helado = (
      await req("POST", `/v1/merchants/${shopId}/menu/products`, { token: owner, payload: { name: "Cuarto de helado", priceMinor: 600_000, variants: [], modifierGroups: [] } })
    ).json().id;
  });

  it("valida: sin valor ni productos", async () => {
    expect((await shopPromo({ kind: "OFFER", title: "Envío gratis", discountType: "FREE_DELIVERY", value: 0, productIds: [helado] })).statusCode).toBe(400);
    const created = await shopPromo({ kind: "OFFER", title: "Envío gratis desde $10.000", discountType: "FREE_DELIVERY", value: 500, minSubtotalMinor: 1_000_000 });
    expect(created.statusCode).toBe(201);
    // El valor no cuenta: se guarda en 0.
    expect(created.json()).toMatchObject({ discountType: "FREE_DELIVERY", value: 0, label: "Envío gratis", productIds: null, live: true });
    const menu = (await req("GET", "/v1/public/merchants/heladeria-envio")).json();
    expect(menu.offers[0]).toMatchObject({ label: "Envío gratis" });
  });

  it("descuenta el envío del total y conserva el costo para el repartidor", async () => {
    const res = await req("POST", "/v1/public/orders", {
      token: await newCustomer(),
      headers: { "idempotency-key": `envio-${++seq}-${Date.now()}` },
      payload: body("DELIVERY"),
    });
    expect(res.statusCode).toBe(201);
    // El envío queda en $1.200 (es lo que se le ofrece al repartidor) y el descuento lo cubre.
    expect(res.json().order).toMatchObject({
      subtotalMinor: 1_200_000,
      deliveryFeeMinor: 120_000,
      discountMinor: 120_000,
      promotion: { label: "Envío gratis", freeDelivery: true },
    });
    expect(res.json().order.totalMinor).toBe(1_200_000);
  });

  it("no aplica a un retiro ni debajo del mínimo; Voyya no regala un envío ya regalado", async () => {
    const customer = await newCustomer();
    expect((await req("POST", "/v1/public/orders/quote", { token: customer, payload: body("PICKUP") })).json()).toMatchObject({ discountMinor: 0, promotion: null });

    // Un cupón de envío gratis de Voyya no suma nada encima: el comercio ya lo regaló.
    const quoted = (await req("POST", "/v1/public/orders/quote", { token: customer, payload: body("DELIVERY", "ENVIOGRATIS") })).json();
    expect(quoted).toMatchObject({ discountMinor: 120_000, promotion: { freeDelivery: true }, couponError: { reason: "COUPON_NOT_APPLICABLE" } });

    const coupon = await shopPromo({ kind: "COUPON", code: "HELADOGRATIS", title: "Envío gratis con cupón", discountType: "FREE_DELIVERY", value: 0 });
    expect(coupon.statusCode, coupon.body).toBe(201);
    const pickupCoupon = (await req("POST", "/v1/public/orders/quote", { token: customer, payload: body("PICKUP", "HELADOGRATIS") })).json();
    expect(pickupCoupon.couponError).toMatchObject({ reason: "COUPON_NOT_APPLICABLE", message: "Este cupón es de envío gratis: elegí envío" });
  });
});

describe("imagen propia de la oferta (ADR 0103)", () => {
  const upload = (url: string, bytes: Buffer, token = owner) => {
    const boundary = `----pedilo${Date.now()}`;
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="promo.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return ctx.app.inject({ method: "PUT", url, headers: { ...bearer(token), "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
  };
  const image = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 30, g: 120, b: 200 } } })
      .jpeg()
      .toBuffer();
  const homeOffer = async (id: string) =>
    ((await req("GET", "/v1/public/cities/tostado/offers")).json() as Array<{ offer: { id: string; imageUrl: string | null } }>).find((o) => o.offer.id === id)?.offer;

  it("se sube, queda en revisión y recién se muestra cuando Voyya la aprueba", async () => {
    const offer = (await promo({ kind: "OFFER", title: "Ofertón de la casa", discountType: "PERCENT", value: 60 })).json();
    const url = `/v1/merchants/${merchantId}/promotions/${offer.id}/image`;

    const res = await upload(url, await image(1600, 900));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().image).toMatchObject({ status: "IN_REVIEW", rejectionReason: null });
    // En revisión, el inicio no la usa.
    expect((await homeOffer(offer.id))?.imageUrl).toBeNull();

    const queue = (await req("GET", "/v1/admin/promotion-images?status=IN_REVIEW", { token: admin })).json();
    expect(queue.map((q: { promotionId: string }) => q.promotionId)).toContain(offer.id);
    expect(queue.find((q: { promotionId: string }) => q.promotionId === offer.id)).toMatchObject({ label: "60% off", merchant: { name: "Pizzería Promo" } });

    const approved = await req("POST", `/v1/admin/promotion-images/${offer.id}/approve`, { token: admin });
    expect(approved.json().image.status).toBe("APPROVED");
    expect((await homeOffer(offer.id))?.imageUrl).toBe(approved.json().image.url);
    expect((await req("POST", `/v1/admin/promotion-images/${offer.id}/approve`, { token: admin })).statusCode).toBe(409);

    // Una imagen nueva vuelve a revisión y deja de mostrarse hasta aprobarla.
    const again = await upload(url, await image(1440, 720));
    expect(again.json().image.status).toBe("IN_REVIEW");
    expect((await homeOffer(offer.id))?.imageUrl).toBeNull();

    const rejected = await req("POST", `/v1/admin/promotion-images/${offer.id}/reject`, { token: admin, payload: { reason: "El texto queda tapado por el descuento" } });
    expect(rejected.json().image).toMatchObject({ status: "REJECTED", rejectionReason: "El texto queda tapado por el descuento" });

    const removed = await ctx.app.inject({ method: "DELETE", url, headers: bearer(owner) });
    expect(removed.json().image).toBeNull();
  });

  it("solo el dueño, solo ofertas, y con resolución suficiente", async () => {
    const offer = (await promo({ kind: "OFFER", title: "Otra oferta", discountType: "FIXED", value: 100000 })).json();
    const coupon = (await promo({ kind: "COUPON", code: "IMAGEN1", title: "Cupón", discountType: "PERCENT", value: 10 })).json();
    const stranger = (await ctx.tokenFor()).token;
    expect((await upload(`/v1/merchants/${merchantId}/promotions/${offer.id}/image`, await image(1600, 800), stranger)).statusCode).toBe(404);
    expect((await upload(`/v1/merchants/${merchantId}/promotions/${coupon.id}/image`, await image(1600, 800))).statusCode).toBe(400);
    expect((await upload(`/v1/merchants/${merchantId}/promotions/${offer.id}/image`, await image(600, 300))).json()).toMatchObject({ error: { code: expect.any(String) } });
    expect((await req("GET", "/v1/admin/promotion-images", { token: owner })).statusCode).toBe(403);
  });
});
