import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { claims, orders, products } from "../src/db/schema";
import { interestSignups, sponsorLinks, surveyResponses } from "../src/modules/interest/schema";
import { auditRowsFor, bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
let admin: string;
beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
});
afterAll(() => ctx.close());
beforeEach(async () => {
  await ctx.db.delete(surveyResponses);
  await ctx.db.delete(interestSignups);
});

const customer = {
  audience: "CUSTOMER",
  name: "Ana",
  contact: "3491 555-123",
  city: "Tostado",
  promoOptIn: false,
  answers: { wouldUse: "YES", orderFrequency: "WEEKLY", categories: ["FOOD", "ICE_CREAM"] },
};
const merchant = {
  audience: "MERCHANT",
  name: "Luis",
  contact: "03491 555124",
  city: "Tostado",
  promoOptIn: false,
  answers: { businessName: "Pizzería Luis", category: "FOOD", delivery: "OWN", weeklyOrders: "UP_TO_20" },
};
const courier = {
  audience: "COURIER",
  name: "Caro",
  contact: "3491555125",
  city: "Tostado",
  promoOptIn: false,
  answers: { vehicle: "MOTO", availability: ["DINNER", "WEEKEND"] },
};
let visitor = 0;
/** Cada envío viene de otra conexión, para no chocar con el límite por IP. */
const post = (payload: object, app = ctx.app, remoteAddress = `10.0.${++visitor >> 8}.${visitor & 255}`) =>
  app.inject({ method: "POST", url: "/v1/public/interest", payload, remoteAddress });
const list = async (query = "") => (await ctx.app.inject({ method: "GET", url: `/v1/admin/interest${query}`, headers: bearer(admin) })).json();

const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, token = admin) =>
  ctx.app.inject({ method, url, headers: bearer(token), ...(payload && { payload }) });

describe("contactos (ADR 0090)", () => {
  it("una sola lista, con buscador por nombre, comercio, celular o email", async () => {
    await post({ ...merchant, name: "José Ñáñez" });
    await post({ ...customer, contact: "ana_1@example.com" });
    await post(courier);
    const found = async (q: string, more = "") => (await list(`?q=${encodeURIComponent(q)}${more}`)).items.map((i: { audience: string }) => i.audience);
    expect((await list()).total).toBe(3);
    expect(await found("jose nanez")).toEqual(["MERCHANT"]);
    expect(await found("PIZZERIA")).toEqual(["MERCHANT"]);
    expect(await found("3491 555-125")).toEqual(["COURIER"]);
    expect(await found("ana_1@")).toEqual(["CUSTOMER"]);
    expect(await found("%")).toEqual([]);
    expect(await found("ana", "&audience=COURIER")).toEqual([]);
    expect(await found("")).toHaveLength(3);
  });
});

const planStage = {
  name: "Preparación",
  weeks: 3,
  startsOn: null as string | null,
  endsOn: null,
  work: "Juntar comercios",
  expected: "",
  requestedWhen: "",
  decision: "",
  chargesServiceFee: false,
  chargesSubscription: false,
  amounts: { CONTENT: 100, INFRA: 300, TAX: 0, PRINT: 0, ADS: 200, PROMOS: 0 },
  goals: [{ metric: "MERCHANTS_JOINED", goal: 8, alert: 5 }],
};
const plan = {
  stages: [planStage],
  ownCategories: ["INFRA"],
  usdRateMinor: 170_000,
  decisionAfterStage: 1,
  reserveMinor: 100,
  fixedMonthlyMinor: 100,
  serviceFeeMinor: 30_000,
  subscriptionMinor: 2_500_000,
  charges: [],
  scenarios: [{ name: "Medio", ordersPerDay: [0], payingMerchants: 1 }],
  pending: [],
  assumptions: [],
};

describe("informe para patrocinadores (ADR 0087)", () => {
  const read = (token: string) => ctx.app.inject({ method: "GET", url: "/v1/public/sponsor-report", headers: { "x-report-token": token } });
  const create = async (payload: object = {}) =>
    (await call("POST", "/v1/admin/sponsor-links", { label: "Municipalidad", expiresInDays: 30, ...payload })).json() as { id: string; token: string };

  it("con el link se ven totales, sin un solo dato personal", async () => {
    await post(merchant);
    await post(courier);
    for (let i = 0; i < 5; i++) await post({ ...customer, contact: `34915552${String(i).padStart(2, "0")}` });
    await post({ ...customer, contact: "ana@example.com", city: "Villa Minetti" });
    const { token } = await create();
    const res = await read(token);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const report = res.json();
    expect(report).toMatchObject({ label: "Municipalidad", actual: null });
    const { CUSTOMER, MERCHANT, COURIER } = report.declared.results;
    expect([CUSTOMER.total, MERCHANT.total, COURIER.total]).toEqual([6, 1, 1]);
    expect(CUSTOMER.questions[0]).toEqual({ key: "nextOrder", answered: 6, counts: [{ option: "YES", count: 6 }, { option: "MAYBE", count: 0 }, { option: "NO", count: 0 }] });
    // Con menos de 5 respuestas, un total podría señalar a una persona.
    expect(MERCHANT.questions).toEqual([]);
    expect(report.approved).toEqual({ merchants: 0, couriers: 0 });
    expect(res.body).not.toMatch(/Ana|Luis|Caro|3491555|example\.com|Villa Minetti|Pizzería/);
  });

  it("los pedidos reales aparecen solo desde la fecha que elige el admin", async () => {
    const { token } = await create({ ordersSince: "2026-01-01" });
    expect((await read(token)).json().actual).toEqual({ since: "2026-01-01", completedOrders: 0, customers: 0, repeatCustomers: 0, merchants: 0, weeks: expect.any(Array) });
  });

  it("cuenta solo los pedidos completados desde esa fecha, y quién volvió a comprar", async () => {
    const ok = async (method: "POST" | "PUT", url: string, token: string, payload?: object, headers = {}) => {
      const res = await ctx.app.inject({ method, url, headers: { ...bearer(token), ...headers }, ...(payload && { payload }) });
      expect(res.statusCode, `${url}: ${res.body}`).toBeLessThan(300);
      return res.json();
    };
    const owner = (await ctx.tokenFor()).token;
    const cityId = (await ok("POST", "/v1/admin/cities", admin, { name: "Tostado", province: "Santa Fe" })).id;
    const categoryId = (await ok("POST", "/v1/admin/categories", admin, { kind: "MERCHANT", name: "Kiosco", commissionCategory: "KIOSK" })).id;
    const merchantId = (
      await ok("POST", "/v1/merchants", owner, { displayName: "Kiosco Informe", legalName: "Ana López", taxId: "20-12345678-6", categoryId, contactPhone: "3491 123456" })
    ).id;
    const base = `/v1/merchants/${merchantId}`;
    const branchId = (await ok("POST", `${base}/branches`, owner, { name: "Centro", cityId, addressLine: "San Martín 1", acceptsPickup: true })).id;
    await ok("PUT", `${base}/branches/${branchId}/hours`, owner, { ranges: Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" })) });
    await ok("POST", `${base}/submit`, owner);
    await ok("POST", `/v1/admin/merchants/${merchantId}/approve`, admin);
    const productId = (await ok("POST", `${base}/menu/products`, owner, { name: "Combo", priceMinor: 1_000_000, variants: [], modifierGroups: [] })).id;
    let n = 0;
    const buy = async (buyer: string, complete = true) => {
      const { order } = await ok(
        "POST",
        "/v1/public/orders",
        buyer,
        { merchantSlug: "kiosco-informe", branchId, fulfillmentType: "PICKUP", paymentMethod: "CASH", items: [{ productId, modifiers: [], quantity: 1 }] },
        { "idempotency-key": `informe-${++n}-${Date.now()}` },
      );
      if (complete) for (const to of ["ACCEPTED", "READY", "PICKED_UP"]) await ok("POST", `${base}/orders/${order.id}/transition`, owner, { to });
      return order.id as string;
    };
    const [first, second] = [await ctx.customerToken(), await ctx.customerToken()];
    const one = await buy(first);
    const two = await buy(first);
    await buy(second);
    await buy(second, false); // sigue en curso: no cuenta
    const old = await buy(second);
    await ctx.db.update(orders).set({ createdAt: new Date("2026-01-05T15:00:00Z") }).where(eq(orders.id, old));

    const { token } = await create({ ordersSince: "2026-02-01" });
    const { actual } = (await read(token)).json();
    expect(actual).toMatchObject({ completedOrders: 3, customers: 2, repeatCustomers: 1, merchants: 1 });
    expect(actual.weeks.at(-1).orders).toBe(3);

    // El mismo escenario, mirado contra las metas del plan.
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
    await ctx.db.update(orders).set({ createdAt: daysAgo(20) }).where(eq(orders.id, one));
    await ctx.db.update(orders).set({ createdAt: daysAgo(10) }).where(eq(orders.id, two));
    const day = (n: number) => new Date(daysAgo(n).getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
    const pilot = {
      ...planStage,
      startsOn: day(25),
      goals: [
        { metric: "MERCHANTS_JOINED", goal: 1, alert: 0 },
        { metric: "ORDERS_PER_DAY", goal: 8, alert: 4 },
        { metric: "REPEAT_RATE", goal: 0.25, alert: 0.1 },
        { metric: "COST_PER_BUYER", goal: 750_000, alert: 1_200_000 },
        { metric: "PROBLEM_RATE", goal: 0.05, alert: 0.1 },
        { metric: "MERCHANTS_READY", goal: 1, alert: 0 },
      ],
    };
    const rejected = await buy(second, false);
    await ok("POST", `${base}/orders/${rejected}/transition`, owner, { to: "REJECTED", reason: "Sin stock" });
    await ctx.db.insert(claims).values({ orderId: two, merchantId, orderCode: "P-1", reason: "MISSING_ITEM", description: "Faltó algo", status: "OPEN", merchantDueAt: new Date() });
    expect((await call("PUT", "/v1/admin/launch-plan", { ...plan, stages: [pilot] })).statusCode).toBe(204);
    expect((await call("POST", "/v1/admin/launch-expenses", { spentOn: day(5), category: "ADS", amountMinor: 500_000, note: "Pauta", paidBy: "INVESTOR" })).statusCode).toBe(201);
    await call("POST", "/v1/admin/launch-expenses", { spentOn: day(5), category: "CONTENT", amountMinor: 400_000, note: "Videos", paidBy: "INVESTOR" });
    await call("POST", "/v1/admin/launch-expenses", { spentOn: day(5), category: "INFRA", amountMinor: 8_500, note: "Fly", paidBy: "OWN" });
    const withPlan = await create({ includesPlan: true });
    const stage = (await read(withPlan.token)).json().plan.stages[0];
    expect(stage).toMatchObject({ state: "RUNNING", spentMinor: 900_000, ownSpentMinor: 8_500 });
    // El admin ve en su panel lo mismo que el inversor.
    expect((await call("GET", "/v1/admin/launch-progress")).json().plan.stages[0]).toEqual(stage);
    expect(stage.goals.map((g: { value: number; status: string }) => [Math.round(g.value * 100) / 100, g.status])).toEqual([
      [1, "MET"], // el comercio que aprobó el admin
      [0.14, "ALERT"], // 2 pedidos en los últimos 14 días
      [1, "MET"], // el único comprador con 14 días cumplidos volvió
      [450_000, "MET"], // $9.000 entre 2 compradores nuevos
      [0.5, "ALERT"], // 1 rechazado y 1 con reclamo, sobre 4
      [1, "MET"], // aprobado, con menú y horarios
    ]);
    expect(stage.sales).toMatchObject({ orders: 3, buyers: 2, newBuyers: 2 });
    expect(stage.sales.weeks.reduce((n: number, w: { total: number }) => n + w.total, 0)).toBe(3);
    await ctx.db.update(products).set({ available: false }).where(eq(products.id, productId));
    expect((await call("GET", "/v1/admin/launch-progress")).json().merchants).toEqual({ approved: 1, ready: 0, withoutMenu: 1, withoutHours: 0, hidden: 0 });
  });

  it("el plan de inversión se ve solo con un link que lo incluye", async () => {
    expect((await call("PUT", "/v1/admin/launch-plan", plan)).statusCode).toBe(204);
    const [without, withPlan] = [await create(), await create({ includesPlan: true })];
    const closed = await read(without.token);
    expect(closed.json().plan).toBeNull();
    expect(closed.body).not.toContain("Juntar comercios");
    const { plan: shown } = (await read(withPlan.token)).json();
    expect(shown).toMatchObject({ totalMinor: 400, untilDecisionMinor: 300, ownMinor: 300, usdRateMinor: 170_000, stages: [{ name: "Preparación", state: "PLANNED", budgetMinor: 300, ownMinor: 300, goals: [{ metric: "MERCHANTS_JOINED", value: null, status: "NO_DATA" }] }] });
  });

  it("la validación cuenta encuestados y contactos, y la decisión del admin mueve las fechas", async () => {
    await post(merchant);
    await post(customer);
    await ctx.app.inject({ method: "POST", url: "/v1/public/surveys", remoteAddress: "10.9.9.9", payload: { audience: "CUSTOMER", answers: { orders30d: "NONE", nextOrder: "YES", feeStyle: "PER_ORDER", phoneOs: "ANDROID" } } });
    const day = (n: number) => new Date(Date.now() - n * 86_400_000 - 3 * 3_600_000).toISOString().slice(0, 10);
    const validation = {
      ...planStage,
      name: "Validación",
      startsOn: day(10),
      endsOn: day(-5),
      goals: [
        { metric: "CUSTOMERS_SURVEYED", goal: 200, alert: 1 },
        { metric: "CUSTOMER_CONTACTS", goal: 1, alert: 0 },
        { metric: "MERCHANTS_INTERESTED", goal: 2, alert: 2 },
      ],
    };
    await call("PUT", "/v1/admin/launch-plan", { ...plan, stages: [validation, planStage] });
    const progress = async () => (await call("GET", "/v1/admin/launch-progress")).json().plan;
    const before = await progress();
    expect(before.currentStage).toBe(0);
    expect(before.stages[0].goals.map((g: { value: number; status: string }) => [g.value, g.status])).toEqual([[2, "CLOSE"], [1, "MET"], [1, "ALERT"]]);

    const decide = (index: number, body: object, token = admin) => call("POST", `/v1/admin/launch-plan/stages/${index}/decision`, body, token);
    const advance = { decision: "ADVANCE", reason: "Hay interés", date: day(0) };
    // Vencida y sin decidir: lo que pasa después de la fecha sigue contando en ella.
    await call("PUT", "/v1/admin/launch-plan", { ...plan, stages: [{ ...validation, endsOn: day(3) }, { ...planStage, startsOn: day(2), endsOn: day(-9) }] });
    const late = await progress();
    expect(late.stages[0]).toMatchObject({ state: "DONE", needsDecision: true });
    expect(late.stages[0].goals[0].value).toBe(2);
    expect(late.stages[1].state).toBe("PLANNED");
    await call("PUT", "/v1/admin/launch-plan", { ...plan, stages: [validation, planStage] });

    expect((await decide(0, advance, (await ctx.tokenFor()).token)).statusCode).toBe(403);
    expect((await decide(1, advance)).statusCode).toBe(409);
    expect((await decide(0, advance)).statusCode).toBe(204);
    expect((await decide(0, advance)).statusCode).toBe(409);
    const after = await progress();
    expect(after).toMatchObject({ currentStage: 1, stages: [{ state: "DONE", endsOn: day(1), needsDecision: false, decisions: [{ decision: "ADVANCE", decidedOn: day(0), reason: "Hay interés" }] }, { state: "RUNNING", startsOn: day(0) }] });
    // Guardar el plan desde el editor no pierde las decisiones.
    const { plan: saved } = (await call("GET", "/v1/admin/launch-plan")).json();
    expect((await call("PUT", "/v1/admin/launch-plan", saved)).statusCode).toBe(204);
    expect((await progress()).stages[0].decisions).toHaveLength(1);
  });

  it("solo un admin ve y cambia el plan y los gastos", async () => {
    const { token: stranger } = await ctx.tokenFor();
    const expense = { spentOn: "2026-12-01", category: "PRINT", amountMinor: 100, note: "QR", paidBy: "INVESTOR" };
    expect((await call("GET", "/v1/admin/launch-plan", undefined, stranger)).statusCode).toBe(403);
    expect((await call("GET", "/v1/admin/launch-progress", undefined, stranger)).statusCode).toBe(403);
    expect((await call("PUT", "/v1/admin/launch-plan", plan, stranger)).statusCode).toBe(403);
    expect((await call("POST", "/v1/admin/launch-expenses", expense, stranger)).statusCode).toBe(403);
    const { id } = (await call("POST", "/v1/admin/launch-expenses", expense)).json();
    expect((await call("GET", "/v1/admin/launch-plan")).json().expenses).toContainEqual({ id, ...expense });
    expect((await call("DELETE", `/v1/admin/launch-expenses/${id}`)).statusCode).toBe(204);
    expect((await call("PUT", "/v1/admin/launch-plan", { ...plan, decisionAfterStage: 5 })).statusCode).toBe(400);
  });

  it("un link revocado, vencido o inventado no abre nada", async () => {
    const revoked = await create();
    expect((await call("DELETE", `/v1/admin/sponsor-links/${revoked.id}`)).statusCode).toBe(204);
    const expired = await create();
    await ctx.db.update(sponsorLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sponsorLinks.id, expired.id));
    for (const token of [revoked.token, expired.token, "un-token-inventado-cualquiera"]) expect((await read(token)).statusCode).toBe(404);
  });

  it("solo un admin crea y ve los links, y el token no se guarda ni se vuelve a mostrar", async () => {
    const { token: stranger } = await ctx.tokenFor();
    expect((await call("POST", "/v1/admin/sponsor-links", { label: "X SA", expiresInDays: 30 }, stranger)).statusCode).toBe(403);
    expect((await call("GET", "/v1/admin/sponsor-links", undefined, stranger)).statusCode).toBe(403);
    const { id, token } = await create({ label: "Cooperativa" });
    await read(token);
    const listed = await call("GET", "/v1/admin/sponsor-links");
    expect(listed.json().find((l: { id: string }) => l.id === id)).toMatchObject({ label: "Cooperativa", active: true, lastViewedAt: expect.any(String) });
    expect(listed.body).not.toContain(token);
    expect(JSON.stringify(await ctx.db.select().from(sponsorLinks))).not.toContain(token);
  });
});

describe("formularios de la web (ADR 0085)", () => {
  it("guarda a un cliente con el celular normalizado", async () => {
    const res = await post(customer);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ ok: true });
    const [row] = await ctx.db.select().from(interestSignups);
    expect(row).toMatchObject({ audience: "CUSTOMER", name: "Ana", phone: "+5493491555123", email: null, answers: customer.answers, promoOptInAt: null });
  });

  it("un cliente puede dejar un email; un comercio o un repartidor, solo el celular", async () => {
    expect((await post({ ...customer, contact: " Ana@Example.com " })).statusCode).toBe(201);
    expect((await ctx.db.select().from(interestSignups))[0]).toMatchObject({ email: "ana@example.com", phone: null });
    for (const body of [merchant, courier]) {
      const res = await post({ ...body, contact: "luis@example.com" });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.reason).toBe("INVALID_CONTACT");
    }
  });

  it("rechaza respuestas de otro formulario y contactos inválidos", async () => {
    expect((await post({ ...customer, answers: courier.answers })).statusCode).toBe(400);
    expect((await post({ ...customer, contact: "123" })).json().error.details.reason).toBe("INVALID_CONTACT");
  });

  it("la misma persona cuenta una vez: la segunda vez actualiza y conserva el primer origen", async () => {
    await post({ ...customer, source: "qr-plaza" });
    await post({ ...customer, contact: "+54 9 3491 555123", source: "instagram", answers: { ...customer.answers, wouldUse: "MAYBE" } });
    const rows = await ctx.db.select().from(interestSignups);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "qr-plaza", answers: { wouldUse: "MAYBE" } });
  });

  it("guarda cuándo aceptó novedades y lo borra si después no las acepta", async () => {
    await post({ ...customer, promoOptIn: true });
    expect((await ctx.db.select().from(interestSignups))[0]!.promoOptInAt).toBeInstanceOf(Date);
    await post(customer);
    expect((await ctx.db.select().from(interestSignups))[0]!.promoOptInAt).toBeNull();
  });

  it("un bot que llena el campo oculto recibe la misma respuesta, pero no se guarda", async () => {
    const res = await post({ ...customer, trap: "http://spam" });
    expect(res.statusCode).toBe(201);
    expect(await ctx.db.select().from(interestSignups)).toHaveLength(0);
  });

  it("filtra los contactos por tipo y cuenta las respuestas de cada uno", async () => {
    await post(customer);
    await post({ ...customer, contact: "ana@example.com", answers: { ...customer.answers, wouldUse: "NO", categories: [] } });
    await post(merchant);
    await post(courier);
    const merchants = await list("?audience=MERCHANT");
    expect(merchants.total).toBe(1);
    expect(merchants.items[0]).toMatchObject({ name: "Luis", phone: "+5493491555124", answers: { businessName: "Pizzería Luis" } });
    const { CUSTOMER, COURIER } = (await call("GET", "/v1/admin/interest/results")).json();
    expect(CUSTOMER.total).toBe(2);
    const of = (r: { questions: { key: string }[] }, key: string) => r.questions.find((q) => q.key === key);
    expect(of(CUSTOMER, "categories")).toMatchObject({ answered: 1, counts: expect.arrayContaining([{ option: "FOOD", count: 1 }, { option: "PHARMACY", count: 0 }]) });
    expect(of(COURIER, "availability")).toEqual({ key: "availability", answered: 1, counts: [{ option: "LUNCH", count: 0 }, { option: "DINNER", count: 1 }, { option: "WEEKEND", count: 1 }] });
    expect((await call("GET", "/v1/admin/launch-progress")).json().weeks.at(-1).total).toBe(4);
  });

  it("solo un admin lee y elimina; el registro de auditoría no guarda los datos personales", async () => {
    await post(customer);
    const { token } = await ctx.tokenFor();
    expect((await ctx.app.inject({ method: "GET", url: "/v1/admin/interest" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/v1/admin/interest", headers: bearer(token) })).statusCode).toBe(403);
    const { id } = (await list()).items[0];
    const del = (t: string) => ctx.app.inject({ method: "DELETE", url: `/v1/admin/interest/${id}`, headers: bearer(t) });
    expect((await del(token)).statusCode).toBe(403);
    expect((await del(admin)).statusCode).toBe(204);
    expect((await del(admin)).statusCode).toBe(404);
    const audit = await auditRowsFor(ctx.db, id);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/Ana|3491555123/);
  });

  it("limita los envíos por IP", async () => {
    const other = await createTestContext();
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await post({ ...customer, contact: `34915551${String(i).padStart(2, "0")}` }, other.app, "10.9.9.9")).statusCode);
    await other.close();
    expect(codes.slice(0, 20).every((c) => c === 201)).toBe(true);
    expect(codes[20]).toBe(429);
  });
});
