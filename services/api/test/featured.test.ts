import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { commissionEntries, merchants } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
let admin: string;
let owner: string;
let cityId: string;
const ids: string[] = [];

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT", url: string, opts: { token?: string; payload?: Body } = {}) =>
  ctx.app.inject({ method, url, headers: { ...(opts.token && bearer(opts.token)) }, ...(opts.payload !== undefined && { payload: opts.payload }) });

const feature = (merchantId: string, days = 7, startsAt = new Date(Date.now() - 60_000).toISOString()) =>
  req("POST", "/v1/admin/featured", { token: admin, payload: { merchantId, cityId, startsAt, days } });

const ranks = async () =>
  new Map(
    ((await req("GET", "/v1/public/cities/tostado/merchants")).json() as Array<{ id: string; featuredRank: number | null }>).map((m) => [m.id, m.featuredRank]),
  );

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  ({ token: owner } = await ctx.tokenFor());
  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  const rubro = (
    await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" } })
  ).json().id;
  for (const name of ["La Esquina", "Pizzería Centro", "Lo de Tito"]) {
    const id = (
      await req("POST", "/v1/merchants", {
        token: owner,
        payload: { displayName: name, legalName: "José Pérez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
      })
    ).json().id as string;
    const branchId = (
      await req("POST", `/v1/merchants/${id}/branches`, { token: owner, payload: { name: "Centro", cityId, addressLine: "San Martín 123", acceptsPickup: true } })
    ).json().id;
    const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
    await req("PUT", `/v1/merchants/${id}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
    await req("POST", `/v1/merchants/${id}/submit`, { token: owner });
    await req("POST", `/v1/admin/merchants/${id}/approve`, { token: admin });
    ids.push(id);
  }
});
afterAll(() => ctx.close());

describe("Destacado en la lista de comercios (ADR 0073)", () => {
  it("solo el admin lo carga; cobra días × tarifa en la liquidación", async () => {
    expect((await req("POST", "/v1/admin/featured", { token: owner, payload: { merchantId: ids[0], cityId, startsAt: new Date().toISOString(), days: 7 } })).statusCode).toBe(403);
    const res = await feature(ids[0]!);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ days: 7, priceMinor: 7 * 150_000, phase: "LIVE" });
    const fees = await ctx.db.select().from(commissionEntries).where(eq(commissionEntries.merchantId, ids[0]!));
    expect(fees.filter((f) => f.kind === "AD_FEE").map((f) => f.amountMinor)).toEqual([7 * 150_000]);
    expect((await ranks()).get(ids[0]!)).toBe(0);
    expect((await ranks()).get(ids[1]!)).toBeNull();
  });

  it("no se duplica y respeta el cupo por ciudad", async () => {
    expect((await feature(ids[0]!)).json().error.details).toMatchObject({ reason: "ALREADY_FEATURED" });
    expect((await feature(ids[1]!)).statusCode).toBe(201);
    const full = await feature(ids[2]!);
    expect(full.statusCode).toBe(409);
    expect(full.json().error.details).toMatchObject({ reason: "NO_SLOTS" });
    expect((await ranks()).get(ids[1]!)).toBe(1);
  });

  it("un comercio cerrado no se muestra destacado; cancelar lo saca", async () => {
    await ctx.db.update(merchants).set({ pausedAt: new Date() }).where(eq(merchants.id, ids[0]!));
    expect((await ranks()).get(ids[0]!)).toBeNull();
    await ctx.db.update(merchants).set({ pausedAt: null }).where(eq(merchants.id, ids[0]!));

    const list = (await req("GET", "/v1/admin/featured", { token: admin })).json() as Array<{ id: string; merchantId: string }>;
    const second = list.find((f) => f.merchantId === ids[1])!;
    expect((await req("POST", `/v1/admin/featured/${second.id}/cancel`, { token: admin })).json().phase).toBe("CANCELLED");
    expect((await ranks()).get(ids[1]!)).toBeNull();
    // Con el lugar libre, entra otro.
    expect((await feature(ids[2]!)).statusCode).toBe(201);
  });
});
