import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { interestSignups } from "../src/modules/interest/schema";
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
const post = (payload: object, app = ctx.app) => app.inject({ method: "POST", url: "/v1/public/interest", payload });
const list = async (query = "") => (await ctx.app.inject({ method: "GET", url: `/v1/admin/interest${query}`, headers: bearer(admin) })).json();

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
    expect(all.sources).toEqual([{ source: null, count: 4 }, { source: "qr-plaza", count: 1 }]);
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
    for (let i = 0; i < 21; i++) codes.push((await post({ ...customer, contact: `34915551${String(i).padStart(2, "0")}` }, other.app)).statusCode);
    await other.close();
    expect(codes.slice(0, 20).every((c) => c === 201)).toBe(true);
    expect(codes[20]).toBe(429);
  });
});
