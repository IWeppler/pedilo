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
  answers: { orders30d: "NONE", nextOrder: "YES", feeStyle: "PER_ORDER", fairPrice: "Lo que sale un alfajor", phoneOs: "IPHONE" },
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
    priceStyle: "COMMISSION",
    fairPrice: "El 5 por ciento",
    ordersNeeded: 20,
    doubts: "Los repartidores",
    nextStep: "DEMO",
    personName: "Luis",
  },
};
const contact = "3491 555124";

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
    await post({ ...merchant, contact: "+54 9 3491 555124", answers: { ...merchant.answers, priceStyle: "FIXED" } });
    const report = await get("/v1/admin/interest?audience=MERCHANT");
    expect(report.total).toBe(1);
    expect(report.items[0]).toMatchObject({
      name: "Luis",
      city: null,
      answers: { businessName: "Pizzería Luis", category: "FOOD", delivery: "NONE", weeklyOrders: "UP_TO_20" },
      survey: { lostOrders: 3, priceStyle: "FIXED" },
    });
    expect(await ctx.db.select().from(surveyResponses)).toHaveLength(1);
  });

  it("el nombre del cliente es opcional; si lo deja, se ve quién contestó", async () => {
    await post(customer);
    await post({ ...customer, answers: { ...customer.answers, personName: "Ana" } });
    await post({ ...customer, answers: { ...customer.answers, personName: "Beto" }, contact: "beto@example.com" });
    expect((await get("/v1/admin/interest?audience=CUSTOMER")).items).toMatchObject([{ name: "Beto", email: "beto@example.com" }]);
    const { total, responses } = await get("/v1/admin/surveys?audience=CUSTOMER");
    expect(total).toBe(3);
    expect(responses.map((r: { answers: { personName: string } }) => r.answers.personName).sort()).toEqual(["Ana", "Beto"]);
    expect(responses.map((r: { email: string | null }) => r.email)).toContain("beto@example.com");
  });

  it("el cliente puede dejar solo su celular o email", async () => {
    expect((await post({ ...customer, contact: "ana@example.com" })).statusCode).toBe(201);
    const report = await get("/v1/admin/interest?audience=CUSTOMER");
    expect(report.items[0]).toMatchObject({ name: null, city: null, email: "ana@example.com", promoOptIn: false });
    expect(report.cities).toEqual([]);
  });

  it("no pisa las respuestas de quien ya se había anotado", async () => {
    const answers = { wouldUse: "MAYBE", orderFrequency: "WEEKLY", categories: ["FOOD"] };
    await ctx.app.inject({ method: "POST", url: "/v1/public/interest", payload: { audience: "CUSTOMER", name: "Ana", contact, city: "Ceres", promoOptIn: true, answers }, remoteAddress: "10.1.1.1" });
    await post({ ...customer, contact });
    expect((await get("/v1/admin/interest?audience=CUSTOMER")).items[0]).toMatchObject({ name: "Ana", city: "Ceres", promoOptIn: true, answers, survey: customer.answers });
  });

  it("el celular es opcional para el comercio, pero si lo deja tiene que servir", async () => {
    expect((await post(merchant)).statusCode).toBe(201);
    expect((await post({ ...merchant, contact: "luis@example.com" })).json().error.details).toEqual({ reason: "INVALID_CONTACT" });
    expect((await post({ ...merchant, contact })).statusCode).toBe(201);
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

  it("el admin ve el conteo de cada pregunta, lo que pierden los comercios y quién contestó", async () => {
    await post(merchant);
    await post({ ...merchant, answers: { ...merchant.answers, lostOrders: 0, lostReasons: ["NONE"], priceStyle: "FIXED", ordersNeeded: 40 } });
    await post(customer);

    const merchants = await get("/v1/admin/surveys?audience=MERCHANT");
    expect(merchants.total).toBe(2);
    expect(merchants.questions.find((q: { key: string }) => q.key === "priceStyle")).toEqual({
      key: "priceStyle",
      answered: 2,
      counts: [
        { option: "FIXED", count: 1 },
        { option: "COMMISSION", count: 1 },
        { option: "MIX", count: 0 },
        { option: "UNSURE", count: 0 },
      ],
    });
    expect(merchants).toMatchObject({ lostPerMonthMinor: 15_500_000, merchantsLosing: 1, ordersNeeded: 30 });
    expect(merchants.comments).toContainEqual(expect.objectContaining({ question: "doubts", text: "Los repartidores", businessName: "Pizzería Luis" }));
    expect(merchants.comments).toContainEqual(expect.objectContaining({ question: "fairPrice", text: "El 5 por ciento" }));
    // Sin celular no entra a «Interesados»: se ve acá quién fue y qué quiere hacer.
    expect(merchants.responses).toHaveLength(2);
    expect(merchants.responses[0]).toMatchObject({ phone: null, answers: { businessName: "Pizzería Luis", personName: "Luis", nextStep: "DEMO" } });

    const customers = await get("/v1/admin/surveys?audience=CUSTOMER");
    expect(customers.responses).toEqual([]);
    expect(customers.comments[0]).toMatchObject({ question: "fairPrice", text: "Lo que sale un alfajor" });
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
    expect(report.body).not.toMatch(/Luis|Los repartidores|5 por ciento|comments|responses/);
  });
});
