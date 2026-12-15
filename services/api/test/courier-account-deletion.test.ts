import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { courierLocations, courierMerchantEntries, courierProfiles, courierPushTokens, deliveries, deliveryRatings, merchantCouriers, orderMessages, users } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** El repartidor elimina su cuenta desde la app (Apple 5.1.1(v), ADR 0078). */
let ctx: TestContext;
let admin: string;
let owner: string;
let cityId: string;
let merchantId: string;
let branchId: string;
let orderId: string;
const deletedInAuth: string[] = [];

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, token: string, payload?: Body, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method, url, headers: { ...bearer(token), ...headers }, ...(payload && { payload }) });
const deleteMe = (token: string) => req("DELETE", "/v1/courier/me", token);

const newCourier = async () => {
  const { token, userId } = await ctx.tokenFor();
  const res = await req("POST", "/v1/courier/profile", token, { displayName: "Juan Pérez", phone: "3491 555-000", vehicle: "MOTO", cityId });
  expect(res.statusCode).toBe(201);
  const id = res.json().id as string;
  await req("POST", `/v1/admin/couriers/${id}/review`, admin, { status: "APPROVED" });
  return { token, userId, id };
};
const newDelivery = async (courierId: string, status: "ASSIGNED" | "DELIVERED") => {
  const [row] = await ctx.db
    .insert(deliveries)
    .values({
      source: "MERCHANT_REQUEST", reference: "E-TEST", merchantId, branchId, cityId, status, courierId,
      pickupName: "Pizzería", pickupAddress: "San Martín 123", dropoffArea: "Centro", dropoffAddress: "Belgrano 456",
      recipientName: "Ana", recipientPhone: "3491 555-123", packageDescription: "Pizza", courierFeeMinor: 150000,
    })
    .returning();
  return row!.id;
};
const owe = (courierId: string, amountMinor: number) =>
  ctx.db.insert(courierMerchantEntries).values({ merchantId, courierId, kind: "PAYMENT", amountMinor, description: "Prueba" });

beforeAll(async () => {
  ctx = await createTestContext({}, { accountDeletion: { authInSupabase: true, deleteAuthUser: async (id) => void deletedInAuth.push(id) } });
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  const buyer = await ctx.customerToken();
  cityId = (await req("POST", "/v1/admin/cities", admin, { name: "Tostado", province: "Santa Fe" })).json().id;
  const categoryId = (await req("POST", "/v1/admin/categories", admin, { kind: "MERCHANT", name: "Gastronomía" })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", owner, { displayName: "Pizzería Bajas", legalName: "José Pérez", taxId: "20-12345678-6", categoryId, contactPhone: "3491 123456" })
  ).json().id;
  branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, owner, { name: "Centro", cityId, addressLine: "San Martín 123", acceptsPickup: true, acceptsDelivery: false })
  ).json().id;
  const ranges = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, owner, { ranges });
  await req("POST", `/v1/merchants/${merchantId}/submit`, owner);
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, admin);
  const productId = (await req("POST", `/v1/merchants/${merchantId}/menu/products`, owner, { name: "Pizza", priceMinor: 900000, variants: [], modifierGroups: [] })).json().id;
  const order = await req("POST", "/v1/public/orders", buyer, { merchantSlug: "pizzeria-bajas", branchId, fulfillmentType: "PICKUP", items: [{ productId, modifiers: [], quantity: 1 }] }, { "idempotency-key": randomUUID() });
  expect(order.statusCode).toBe(201);
  orderId = order.json().order.id;
});
afterAll(() => ctx.close());

describe("el repartidor elimina su cuenta", () => {
  it("borra sus datos y deja los envíos para el comercio, sin su nombre ni teléfono", async () => {
    const c = await newCourier();
    const deliveryId = await newDelivery(c.id, "DELIVERED");
    await ctx.db.insert(courierPushTokens).values({ courierId: c.id, expoToken: "ExponentPushToken[baja]" });
    await ctx.db.insert(courierLocations).values({ courierId: c.id, lat: -29.2, lng: -61.7, recordedAt: new Date() });
    await ctx.db.insert(merchantCouriers).values({ merchantId, courierId: c.id });
    await ctx.db.insert(orderMessages).values({ orderId, thread: "COURIER", sender: "COURIER", courierId: c.id, senderUserId: c.userId, body: "Soy Juan" });
    await ctx.db.insert(deliveryRatings).values({ deliveryId, kind: "COURIER_BY_MERCHANT", courierId: c.id, merchantId, reference: "E-TEST", stars: 5, comment: "Juan, un genio" });

    expect((await deleteMe(c.token)).statusCode).toBe(204);

    expect(deletedInAuth).toContain(c.userId);
    expect(await ctx.db.select().from(users).where(eq(users.id, c.userId))).toEqual([]);
    const [profile] = await ctx.db.select().from(courierProfiles).where(eq(courierProfiles.id, c.id));
    expect(profile).toMatchObject({ userId: null, displayName: "Repartidor eliminado", phone: "", available: false, status: "SUSPENDED" });
    const [delivery] = await ctx.db.select().from(deliveries).where(eq(deliveries.id, deliveryId));
    expect(delivery).toMatchObject({ courierId: c.id, courierFeeMinor: 150000 });
    for (const table of [courierPushTokens, courierLocations, merchantCouriers, orderMessages]) {
      expect(await ctx.db.select().from(table).where(eq(table.courierId, c.id))).toEqual([]);
    }
    const [rating] = await ctx.db.select().from(deliveryRatings).where(eq(deliveryRatings.deliveryId, deliveryId));
    expect(rating).toMatchObject({ stars: 5, comment: null });
  });

  it("el admin ya no lo ve ni lo puede volver a aprobar", async () => {
    const c = await newCourier();
    expect((await deleteMe(c.token)).statusCode).toBe(204);
    const list = await req("GET", "/v1/admin/couriers", admin);
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).not.toContain(c.id);
    expect((await req("POST", `/v1/admin/couriers/${c.id}/review`, admin, { status: "APPROVED" })).statusCode).toBe(404);
  });

  it("no se puede con un envío en curso", async () => {
    const c = await newCourier();
    await newDelivery(c.id, "ASSIGNED");
    const res = await deleteMe(c.token);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.reason).toBe("ACTIVE_DELIVERIES");
  });

  it("no se puede si le debe efectivo a un comercio", async () => {
    const c = await newCourier();
    await owe(c.id, -50000);
    const res = await deleteMe(c.token);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.reason).toBe("OWES_MERCHANT");
  });

  it("sí se puede si es el comercio el que le debe", async () => {
    const c = await newCourier();
    await owe(c.id, 50000);
    expect((await deleteMe(c.token)).statusCode).toBe(204);
  });

  it("sí se puede sin haber terminado el registro", async () => {
    const { token, userId } = await ctx.tokenFor();
    expect((await deleteMe(token)).statusCode).toBe(204);
    expect(deletedInAuth).toContain(userId);
  });

  it("una cuenta que también es de un comercio se da de baja por soporte", async () => {
    const res = await deleteMe(owner);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.reason).toBe("ACCOUNT_HAS_ROLES");
  });
});
