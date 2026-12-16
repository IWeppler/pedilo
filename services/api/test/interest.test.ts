import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { orders } from "../src/db/schema";
import { interestSignups, sponsorLinks } from "../src/modules/interest/schema";
import { auditRowsFor, bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
let admin: string;
beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.db.delete(interestSignups));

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

describe("etapas y evolución (ADR 0087)", () => {
  it("alguien nuevo empieza en «Nuevo»; el admin lo pasa de etapa y queda en la auditoría", async () => {
    await post(merchant);
    const { id, stage } = (await list()).items[0];
    expect(stage).toBe("NEW");
    expect((await call("PATCH", `/v1/admin/interest/${id}`, { stage: "MEETING" })).statusCode).toBe(204);
    const report = await list();
    expect(report.items[0].stage).toBe("MEETING");
    expect(report.stages.MERCHANT).toEqual({ NEW: 0, CONTACTED: 0, MEETING: 1, JOINED: 0, DISCARDED: 0 });
    const audit = await auditRowsFor(ctx.db, id);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/Luis|3491555124/);
  });

  it("volver a completar el formulario no lo devuelve a «Nuevo»", async () => {
    await post(merchant);
    const { id } = (await list()).items[0];
    await call("PATCH", `/v1/admin/interest/${id}`, { stage: "CONTACTED" });
    await post({ ...merchant, name: "Luis Pérez" });
    expect((await list()).items[0]).toMatchObject({ name: "Luis Pérez", stage: "CONTACTED" });
  });

  it("filtra por etapa y solo un admin la cambia", async () => {
    await post(merchant);
    await post({ ...merchant, contact: "3491555130" });
    const { id } = (await list()).items[0];
    await call("PATCH", `/v1/admin/interest/${id}`, { stage: "JOINED" });
    const joined = await list("?audience=MERCHANT&stage=JOINED");
    expect(joined.total).toBe(1);
    expect(joined.items[0].id).toBe(id);
    const { token } = await ctx.tokenFor();
    expect((await call("PATCH", `/v1/admin/interest/${id}`, { stage: "NEW" }, token)).statusCode).toBe(403);
    expect((await call("PATCH", `/v1/admin/interest/${id}`, { stage: "OTRA" })).statusCode).toBe(400);
    expect((await call("PATCH", "/v1/admin/interest/11111111-1111-4111-8111-111111111111", { stage: "NEW" })).statusCode).toBe(404);
  });

  it("muestra cuántos se anotaron por semana y cuántos sumó cada campaña", async () => {
    await post({ ...merchant, source: "qr-plaza" });
    await post({ ...customer, source: "qr-plaza" });
    await ctx.db.update(interestSignups).set({ createdAt: new Date(Date.now() - 7 * 86_400_000) }).where(eq(interestSignups.audience, "CUSTOMER"));
    const { id } = (await list("?audience=MERCHANT")).items[0];
    await call("PATCH", `/v1/admin/interest/${id}`, { stage: "JOINED" });
    const report = await list();
    expect(report.weeks).toHaveLength(12);
    expect(report.weeks.slice(-2)).toEqual([
      { week: expect.any(String), CUSTOMER: 1, MERCHANT: 0, COURIER: 0 },
      { week: expect.any(String), CUSTOMER: 0, MERCHANT: 1, COURIER: 0 },
    ]);
    expect(report.sources).toEqual([{ source: "qr-plaza", count: 2, joined: 1 }]);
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
    expect(report.declared.totals).toEqual({ CUSTOMER: 6, MERCHANT: 1, COURIER: 1 });
    expect(report.declared.wouldUse).toEqual({ YES: 6, MAYBE: 0, NO: 0 });
    // Una localidad con pocas respuestas podría señalar a una persona: va junta, sin nombre.
    expect(report.declared.cities).toEqual([{ city: "Tostado", count: 7 }]);
    expect(report.declared.otherCities).toBe(1);
    expect(res.body).not.toMatch(/Ana|Luis|Caro|3491555|example\.com|Villa Minetti|Pizzería/);
  });

  it("muestra el avance: quien llegó a reunión también fue contactado", async () => {
    for (const [contact, stage] of [["3491555140", "CONTACTED"], ["3491555141", "MEETING"], ["3491555142", "JOINED"], ["3491555143", "DISCARDED"], ["3491555144", "NEW"]] as const) {
      await post({ ...merchant, contact });
      await ctx.db.update(interestSignups).set({ stage }).where(eq(interestSignups.contactKey, `+549${contact}`));
    }
    const { token } = await create();
    expect((await read(token)).json().declared.progress.MERCHANT).toEqual({ signups: 5, contacted: 3, meeting: 2, joined: 1 });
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
        { metric: "ORDERS_PER_DAY", goal: 8, alert: 4 },
        { metric: "REPEAT_RATE", goal: 0.25, alert: 0.1 },
        { metric: "COST_PER_BUYER", goal: 750_000, alert: 1_200_000 },
      ],
    };
    expect((await call("PUT", "/v1/admin/launch-plan", { ...plan, stages: [pilot] })).statusCode).toBe(204);
    expect((await call("POST", "/v1/admin/launch-expenses", { spentOn: day(5), category: "ADS", amountMinor: 500_000, note: "Pauta", paidBy: "INVESTOR" })).statusCode).toBe(201);
    await call("POST", "/v1/admin/launch-expenses", { spentOn: day(5), category: "CONTENT", amountMinor: 400_000, note: "Videos", paidBy: "INVESTOR" });
    await call("POST", "/v1/admin/launch-expenses", { spentOn: day(5), category: "INFRA", amountMinor: 8_500, note: "Fly", paidBy: "OWN" });
    const withPlan = await create({ includesPlan: true });
    const stage = (await read(withPlan.token)).json().plan.stages[0];
    expect(stage).toMatchObject({ state: "RUNNING", spentMinor: 900_000, ownSpentMinor: 8_500 });
    expect(stage.goals.map((g: { value: number; status: string }) => [Math.round(g.value * 100) / 100, g.status])).toEqual([
      [0.14, "ALERT"], // 2 pedidos en los últimos 14 días
      [1, "MET"], // el único comprador con 14 días cumplidos volvió
      [450_000, "MET"], // $9.000 entre 2 compradores nuevos
    ]);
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

  it("solo un admin ve y cambia el plan y los gastos", async () => {
    const { token: stranger } = await ctx.tokenFor();
    const expense = { spentOn: "2026-12-01", category: "PRINT", amountMinor: 100, note: "QR", paidBy: "INVESTOR" };
    expect((await call("GET", "/v1/admin/launch-plan", undefined, stranger)).statusCode).toBe(403);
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

  it("el admin ve el resumen y la lista por tipo", async () => {
    await post({ ...customer, source: "qr-plaza" });
    await post({ ...customer, contact: "ana@example.com", city: "tostado ", answers: { ...customer.answers, wouldUse: "NO", categories: ["FOOD"] } });
    await post({ ...customer, contact: "3491555199", city: "Ceres" });
    await post(merchant);
    await post(courier);
    const all = await list();
    expect(all.totals).toEqual({ CUSTOMER: 3, MERCHANT: 1, COURIER: 1 });
    expect(all.wouldUse).toEqual({ YES: 2, MAYBE: 0, NO: 1 });
    expect(all.categories.slice(0, 2)).toEqual([{ category: "FOOD", count: 3 }, { category: "ICE_CREAM", count: 2 }]);
    expect(all.cities).toEqual([{ city: "Tostado", count: 4 }, { city: "Ceres", count: 1 }]);
    expect(all.sources).toEqual([{ source: null, count: 4, joined: 0 }, { source: "qr-plaza", count: 1, joined: 0 }]);
    const merchants = await list("?audience=MERCHANT");
    expect(merchants.total).toBe(1);
    expect(merchants.items[0]).toMatchObject({ name: "Luis", phone: "+5493491555124", answers: { businessName: "Pizzería Luis" } });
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
