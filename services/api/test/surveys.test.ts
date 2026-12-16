import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { interestSignups, surveyResponses } from "../src/modules/interest/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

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
  source: "Instagram",
  answers: { orders30d: "NONE", useful: ["PRICES"], nextOrder: "YES", phoneOs: "IPHONE", wantedMerchants: "Pizzería Luis" },
};
const merchant = {
  audience: "MERCHANT",
  answers: {
    businessName: "Pizzería Luis",
    category: "FOOD",
    role: "OWNER",
    channels: ["WHATSAPP"],
    weeklyOrders: "UP_TO_20",
    menuPlace: "ON_REQUEST",
    manualWork: ["SEND_MENU"],
    lostOrders: 3,
    ticketMinor: 1_200_000,
    lostReasons: ["NO_COURIER"],
    delivery: "NONE",
    value: ["NEW_CUSTOMERS"],
    price: "MAYBE",
    ordersNeeded: 20,
    doubts: "Los repartidores",
    nextStep: "NOTHING",
  },
};
const contact = { name: "Luis", contact: "3491 555124", city: "Tostado", promoOptIn: false };

let visitor = 0;
const post = (payload: object) => ctx.app.inject({ method: "POST", url: "/v1/public/surveys", payload, remoteAddress: `10.1.0.${++visitor}` });
const get = async (url: string) => (await ctx.app.inject({ method: "GET", url, headers: bearer(admin) })).json();

describe("cuestionarios (ADR 0089)", () => {
  it("se pueden contestar sin dejar datos", async () => {
    expect((await post(customer)).statusCode).toBe(201);
    expect((await post(merchant)).statusCode).toBe(201);
    expect(await ctx.db.select().from(interestSignups)).toHaveLength(0);
    const rows = await ctx.db.select().from(surveyResponses);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ audience: "CUSTOMER", source: "instagram", signupId: null, answers: customer.answers });
  });

  it("con datos, la persona entra a «Interesados» y si contesta de nuevo cuenta una vez", async () => {
    await post({ ...merchant, contact });
    await post({ ...merchant, contact: { ...contact, contact: "+54 9 3491 555124" }, answers: { ...merchant.answers, price: "YES" } });
    const report = await get("/v1/admin/interest?audience=MERCHANT");
    expect(report.total).toBe(1);
    expect(report.items[0]).toMatchObject({
      name: "Luis",
      answers: { businessName: "Pizzería Luis", category: "FOOD", delivery: "NONE", weeklyOrders: "UP_TO_20" },
      survey: { lostOrders: 3, price: "YES" },
    });
    expect(await ctx.db.select().from(surveyResponses)).toHaveLength(1);
  });

  it("no pisa las respuestas de quien ya se había anotado", async () => {
    const answers = { wouldUse: "MAYBE", orderFrequency: "WEEKLY", categories: ["FOOD"] };
    await ctx.app.inject({ method: "POST", url: "/v1/public/interest", payload: { audience: "CUSTOMER", ...contact, answers }, remoteAddress: "10.1.1.1" });
    await post({ ...customer, contact });
    expect((await get("/v1/admin/interest?audience=CUSTOMER")).items[0]).toMatchObject({ answers, survey: customer.answers });
  });

  it("un comercio que elige un próximo paso tiene que dejar su celular", async () => {
    const answers = { ...merchant.answers, nextStep: "DEMO" };
    expect((await post({ ...merchant, answers })).json().error.details).toEqual({ reason: "INVALID_CONTACT" });
    expect((await post({ ...merchant, answers, contact: { ...contact, contact: "luis@example.com" } })).statusCode).toBe(400);
    expect((await post({ ...merchant, answers, contact })).statusCode).toBe(201);
  });

  it("rechaza respuestas inválidas y no guarda las de un bot", async () => {
    expect((await post({ ...customer, answers: { nextOrder: "YES" } })).statusCode).toBe(400);
    expect((await post({ ...customer, trap: "x" })).statusCode).toBe(201);
    expect(await ctx.db.select().from(surveyResponses)).toHaveLength(0);
  });

  it("al borrar a una persona se va también su cuestionario", async () => {
    await post({ ...merchant, contact });
    const { id } = (await get("/v1/admin/interest?audience=MERCHANT")).items[0];
    await ctx.app.inject({ method: "DELETE", url: `/v1/admin/interest/${id}`, headers: bearer(admin) });
    expect(await ctx.db.select().from(surveyResponses)).toHaveLength(0);
  });

  it("el admin ve el conteo de cada pregunta, lo que pierden los comercios y a quiénes piden", async () => {
    await post(merchant);
    await post({ ...merchant, answers: { ...merchant.answers, lostOrders: 0, lostReasons: ["NONE"], price: "YES", ordersNeeded: 40 } });
    await post(customer);
    await post({ ...customer, answers: { ...customer.answers, wantedMerchants: "pizzeria luis, Kiosco Sol" } });

    const merchants = await get("/v1/admin/surveys?audience=MERCHANT");
    expect(merchants.total).toBe(2);
    expect(merchants.questions.find((q: { key: string }) => q.key === "price")).toEqual({
      key: "price",
      answered: 2,
      counts: [
        { option: "YES", count: 1 },
        { option: "MAYBE", count: 1 },
        { option: "NO", count: 0 },
      ],
    });
    expect(merchants).toMatchObject({ lostPerMonthMinor: 15_500_000, merchantsLosing: 1, ordersNeeded: 30 });
    expect(merchants.comments[0]).toMatchObject({ question: "doubts", text: "Los repartidores", businessName: "Pizzería Luis" });

    const customers = await get("/v1/admin/surveys?audience=CUSTOMER");
    expect(customers.requestedMerchants).toEqual([
      { name: "Pizzería Luis", count: 2 },
      { name: "Kiosco Sol", count: 1 },
    ]);
    const { token } = await ctx.tokenFor();
    expect((await ctx.app.inject({ method: "GET", url: "/v1/admin/surveys?audience=CUSTOMER", headers: bearer(token) })).statusCode).toBe(403);
  });

  it("el informe las muestra recién con 5 respuestas, sin nombres ni comentarios", async () => {
    const { token } = (
      await ctx.app.inject({ method: "POST", url: "/v1/admin/sponsor-links", headers: bearer(admin), payload: { label: "Cámara", expiresInDays: 30 } })
    ).json();
    const read = () => ctx.app.inject({ method: "GET", url: "/v1/public/sponsor-report", headers: { "x-report-token": token } });
    for (let i = 0; i < 4; i++) await post(merchant);
    expect((await read()).json().declared.surveys).toEqual({ CUSTOMER: null, MERCHANT: null });
    await post(merchant);
    const report = await read();
    expect(report.json().declared.surveys.MERCHANT).toMatchObject({ total: 5, lostPerMonthMinor: 15_500_000, merchantsLosing: 5 });
    expect(report.body).not.toMatch(/Luis|Los repartidores|comments|requestedMerchants/);
  });
});
