import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { branches, categories, cities, customerProfiles, merchants, orders, users } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
let admin: string;
let merchantId: string;
let branchId: string;

const DAY = 86_400_000;
const get = async (url: string, token = admin) => (await ctx.app.inject({ method: "GET", url: `/v1/admin/${url}`, headers: bearer(token) })).json();

async function customer(displayName: string, phone: string, email: string | null, orderAges: number[], status: "PICKED_UP" | "CANCELLED" = "PICKED_UP") {
  const userId = randomUUID();
  await ctx.db.insert(users).values({ id: userId, email });
  await ctx.db.insert(customerProfiles).values({ userId, displayName, phone });
  for (const age of orderAges) {
    await ctx.db.insert(orders).values({
      code: "P-TEST", merchantId, branchId, merchantName: "La Esquina", merchantSlug: "la-esquina", branchName: "Centro", branchAddress: "San Martín 1",
      status, fulfillmentType: "PICKUP", paymentMethod: "CASH", paymentStatus: "PENDING", customerName: displayName, customerPhone: phone, customerUserId: userId,
      subtotalMinor: 1000, deliveryFeeMinor: 0, totalMinor: 1000, idempotencyKey: randomUUID(), createdAt: new Date(Date.now() - age * DAY),
    });
  }
}

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  const [city] = await ctx.db.insert(cities).values({ name: "Tostado", province: "Santa Fe", slug: "tostado" }).returning();
  const [rubro] = await ctx.db.insert(categories).values({ kind: "MERCHANT", name: "Comida", slug: "comida" }).returning();
  const [merchant] = await ctx.db
    .insert(merchants)
    .values({ displayName: "La Esquina", legalName: "La Esquina", taxId: "20123456786", slug: "la-esquina", categoryId: rubro!.id, contactPhone: "3491 123456", status: "APPROVED" })
    .returning();
  merchantId = merchant!.id;
  const [branch] = await ctx.db.insert(branches).values({ merchantId, cityId: city!.id, name: "Centro", addressLine: "San Martín 1", timezone: "America/Argentina/Cordoba" }).returning();
  branchId = branch!.id;

  await customer("José Seguido", "3491 555001", null, [1, 5, 9, 40, 50]);
  await customer("Ana Perdida", "3491 555002", "ana@example.com", [45, 60]);
  await customer("Luis Nuevo", "3491 555003", null, []);
  await customer("Eva Cancelada", "3491 555004", null, [2], "CANCELLED");
  const signUp = (name: string, contact: string) =>
    ctx.app.inject({
      method: "POST", url: "/v1/public/interest",
      payload: { audience: "CUSTOMER", name, contact, city: "Tostado", promoOptIn: true, answers: { wouldUse: "YES", orderFrequency: "WEEKLY", categories: ["FOOD"] } },
    });
  await signUp("Ana", "Ana@Example.com"); // Ya tiene cuenta con ese email.
  await signUp("Luis", "3491 555003"); // Ya tiene cuenta con ese celular.
  await signUp("Marta", "3491 555009");
});
afterAll(() => ctx.close());

describe("lista de clientes (ADR 0092)", () => {
  it("es solo para el admin", async () => {
    const { token } = await ctx.tokenFor();
    expect((await get("customer-directory", token)).error).toBeDefined();
  });

  it("cuenta pedidos completados y no repite a quien se anotó y después se registró", async () => {
    const { summary, items } = await get("customer-directory");
    expect(summary).toEqual({ registered: 4, signedUp: 1, active: 1, repeat: 2, withoutOrders: 2 });
    expect(items.map((i: { name: string; segment: string; orders: number }) => [i.name, i.segment, i.orders])).toEqual([
      ["José Seguido", "MANY", 5],
      ["Ana Perdida", "FEW", 2],
      ["Eva Cancelada", "NO_ORDERS", 0],
      ["Luis Nuevo", "NO_ORDERS", 0],
      ["Marta", "WEB", 0],
    ]);
  });

  it("filtra por cantidad de pedidos, por último pedido y por búsqueda", async () => {
    const names = async (query: string) => (await get(`customer-directory?${query}`)).items.map((i: { name: string }) => i.name);
    expect(await names("segment=FEW")).toEqual(["Ana Perdida"]);
    expect(await names("active=true")).toEqual(["José Seguido"]);
    expect(await names("active=false")).toEqual(["Ana Perdida"]);
    expect(await names("q=jose")).toEqual(["José Seguido"]);
    expect(await names("q=3491%20555009")).toEqual(["Marta"]);
    expect(await names("page=9")).toHaveLength(5);
  });

  it("la lista de comercios dice cuánto vendió cada uno en 30 días", async () => {
    expect((await get("merchant-directory")).items[0]).toMatchObject({ name: "La Esquina", orders30d: 3 });
  });
});
