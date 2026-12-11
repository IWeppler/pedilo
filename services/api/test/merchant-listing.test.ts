import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { merchants } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
let admin: string;
let owner: string;
let buyer: string;
let merchantId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT", url: string, opts: { token?: string; payload?: Body } = {}) =>
  ctx.app.inject({ method, url, headers: { ...(opts.token && bearer(opts.token)) }, ...(opts.payload !== undefined && { payload: opts.payload }) });

const listed = async () => {
  const list = (await req("GET", "/v1/public/cities/tostado/merchants")).json() as Array<{ id: string }>;
  return list.some((m) => m.id === merchantId);
};
const opens = async () => (await req("GET", "/v1/public/merchants/la-esquina")).statusCode;

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  buyer = await ctx.customerToken();
  ({ token: owner } = await ctx.tokenFor());
  const cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (
    await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" } })
  ).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "La Esquina", legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  const branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", acceptsPickup: true },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
});
afterAll(() => ctx.close());

describe("Mercado Pago para aparecer en la app (ADR 0071)", () => {
  it("por defecto no se exige: aparece con efectivo", async () => {
    expect((await req("GET", "/v1/merchant-listing-settings")).json()).toMatchObject({ requireCardPayment: false });
    expect(await listed()).toBe(true);
    expect(await opens()).toBe(200);
  });

  it("solo el admin cambia el requisito", async () => {
    expect((await req("PUT", "/v1/admin/merchant-listing-settings", { token: owner, payload: { requireCardPayment: true } })).statusCode).toBe(403);
  });

  it("exigido: sin Mercado Pago no aparece, no se abre ni se guarda como favorito", async () => {
    const res = await req("PUT", "/v1/admin/merchant-listing-settings", { token: admin, payload: { requireCardPayment: true } });
    expect(res.json()).toMatchObject({ requireCardPayment: true });
    expect(await listed()).toBe(false);
    expect(await opens()).toBe(404);
    expect((await req("PUT", `/v1/customer/favorites/${merchantId}`, { token: buyer })).statusCode).toBe(404);
  });

  it("con la excepción del admin vuelve a aparecer, y el comercio lo ve en su perfil", async () => {
    const res = await req("PUT", `/v1/admin/merchants/${merchantId}/card-payment-exempt`, { token: admin, payload: { exempt: true } });
    expect(res.json().payment).toMatchObject({ acceptsCard: false, cardExempt: true });
    expect(await listed()).toBe(true);
    await req("PUT", `/v1/admin/merchants/${merchantId}/card-payment-exempt`, { token: admin, payload: { exempt: false } });
    expect(await listed()).toBe(false);
  });

  it("con Mercado Pago conectado aparece y ofrece tarjeta", async () => {
    await ctx.db.update(merchants).set({ acceptsMercadoPago: true }).where(eq(merchants.id, merchantId));
    expect(await listed()).toBe(true);
    expect((await req("GET", "/v1/public/merchants/la-esquina")).json().merchant.payment).toMatchObject({ card: true, cash: true });
  });
});
