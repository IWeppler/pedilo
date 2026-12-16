import { describe, expect, it } from "vitest";

import { checkSurvey, lostPerMonthMinor, signupAnswers, surveyQuestions, surveyScreens } from "./surveys";

const merchant = {
  businessName: "Pizzería Luis",
  category: "FOOD",
  role: "OWNER",
  channels: ["WHATSAPP", "PHONE"],
  weeklyOrders: "UP_TO_50",
  menuPlace: "ON_REQUEST",
  lostOrders: 3,
  ticketMinor: 1_200_000,
  delivery: "HIRED",
  peakDelivery: "SOMETIMES",
  value: ["NEW_CUSTOMERS"],
  priceStyle: "FIXED",
  nextStep: "DEMO",
};
const customer = {
  orders30d: "FOUR_TO_TEN",
  knewMerchant: "NO",
  searchedIn: "INSTAGRAM",
  problems: ["SLOW_REPLY"],
  outcome: "OTHER_MERCHANT",
  nextOrder: "YES",
  feeStyle: "PER_ORDER",
  phoneOs: "ANDROID",
};
const ids = (audience: "CUSTOMER" | "MERCHANT", answers: Record<string, string>) => surveyScreens(audience, answers).map((s) => s.id);

describe("cuestionarios", () => {
  it("acepta respuestas completas, con las opcionales vacías", () => {
    expect(checkSurvey("MERCHANT", merchant)).toEqual({ ok: true, answers: merchant });
    expect(checkSurvey("CUSTOMER", customer)).toEqual({ ok: true, answers: customer });
  });

  it("a quien no tuvo pedidos no le pregunta por ellos", () => {
    expect(ids("CUSTOMER", { orders30d: "NONE" })).not.toContain("last-order");
    expect(ids("CUSTOMER", { orders30d: "MORE_THAN_TEN" })).toContain("last-order");
    expect(ids("MERCHANT", { weeklyOrders: "NONE" })).not.toContain("lost");
    expect(ids("MERCHANT", { weeklyOrders: "UP_TO_20" })).toContain("lost");
  });

  it("descarta lo que no corresponde: preguntas ocultas, claves y opciones inventadas", () => {
    const result = checkSurvey("CUSTOMER", { ...customer, orders30d: "NONE", otra: "x" });
    expect(result).toEqual({ ok: true, answers: { orders30d: "NONE", nextOrder: "YES", feeStyle: "PER_ORDER", phoneOs: "ANDROID" } });
    expect(checkSurvey("CUSTOMER", { ...customer, nextOrder: "QUIZAS" })).toMatchObject({ ok: false, errors: { nextOrder: "Elegí una opción." } });
  });

  it("dice qué falta y respeta el máximo de opciones", () => {
    expect(checkSurvey("MERCHANT", { ...merchant, businessName: " ", priceStyle: undefined, value: ["NEW_CUSTOMERS", "FULL_ORDERS", "PAID"] })).toEqual({
      ok: false,
      errors: { businessName: "Completá este dato.", priceStyle: "Elegí una opción.", value: "Elegí hasta 2." },
    });
    expect(checkSurvey("MERCHANT", { ...merchant, lostOrders: -1 })).toMatchObject({ ok: false, errors: { lostOrders: expect.any(String) } });
    expect(checkSurvey("MERCHANT", { ...merchant, lostOrders: 2.5 })).toMatchObject({ ok: false });
  });

  it("de lo que pasó se puede marcar todo", () => {
    const problems = ["SLOW_REPLY", "NO_PRICES", "DELIVERY_COST", "CLOSED", "NO_DELIVERY", "LATE"];
    expect(checkSurvey("CUSTOMER", { ...customer, problems })).toMatchObject({ ok: true, answers: { problems } });
  });

  it("no sugiere un precio: pregunta cuánto y cómo", () => {
    for (const audience of ["CUSTOMER", "MERCHANT"] as const) {
      expect(JSON.stringify(surveyScreens(audience, {}))).not.toMatch(/\$\s?\d/);
      expect(surveyQuestions(audience).map((q) => q.key)).toContain("fairPrice");
    }
  });

  it("es corto: hasta 7 pantallas para un cliente y 10 para un comercio", () => {
    expect(surveyScreens("CUSTOMER", {}).length).toBeLessThanOrEqual(7);
    expect(surveyScreens("MERCHANT", {}).length).toBeLessThanOrEqual(10);
  });

  it("si vende otra cosa pregunta cuál, y farmacia no está", () => {
    expect(checkSurvey("MERCHANT", { ...merchant, category: "OTHER" })).toMatchObject({ ok: false, errors: { categoryOther: "Completá este dato." } });
    expect(checkSurvey("MERCHANT", { ...merchant, category: "OTHER", categoryOther: "Flores" })).toMatchObject({ ok: true, answers: { categoryOther: "Flores" } });
    expect(checkSurvey("MERCHANT", { ...merchant, categoryOther: "Flores" })).toEqual({ ok: true, answers: merchant });
    expect(checkSurvey("MERCHANT", { ...merchant, category: "PHARMACY" })).toMatchObject({ ok: false });
  });

  it("a quien pediría por Voyya no le pregunta de qué dependería", () => {
    const asks = (nextOrder: string) => surveyScreens("CUSTOMER", { nextOrder }).flatMap((x) => x.questions).some((q) => q.key === "dependsOn");
    expect(asks("YES")).toBe(false);
    expect(asks("MAYBE")).toBe(true);
  });

  it("al comercio le pregunta qué le serviría antes de contarle qué es Voyya", () => {
    const order = ids("MERCHANT", {});
    expect(order.indexOf("need")).toBeGreaterThan(-1);
    expect(order.indexOf("need")).toBeLessThan(order.indexOf("voyya"));
  });

  it("«Nada de esto» no se combina con otras opciones", () => {
    expect(checkSurvey("MERCHANT", { ...merchant, value: ["NONE", "PAID"] })).toMatchObject({ ok: false, errors: { value: expect.any(String) } });
    expect(checkSurvey("MERCHANT", { ...merchant, value: ["NONE"] })).toMatchObject({ ok: true });
  });
});

describe("cuánto pierde un comercio por mes", () => {
  it("pedidos perdidos por semana × lo que vale uno, redondeado para abajo a $5.000", () => {
    expect(lostPerMonthMinor(3, 1_200_000)).toBe(15_500_000);
  });
  it("sin pérdidas o sin dato no inventa nada", () => {
    expect(lostPerMonthMinor(0, 1_200_000)).toBeNull();
    expect(lostPerMonthMinor(undefined, 1_200_000)).toBeNull();
    expect(lostPerMonthMinor(3, undefined)).toBeNull();
    expect(lostPerMonthMinor(1, 100)).toBeNull();
  });
});

it("quien deja sus datos entra a «Interesados» con respuestas equivalentes", () => {
  expect(signupAnswers("MERCHANT", merchant)).toEqual({ businessName: "Pizzería Luis", category: "FOOD", delivery: "HIRED", weeklyOrders: "UP_TO_50" });
  expect(signupAnswers("MERCHANT", { ...merchant, weeklyOrders: "NONE", delivery: undefined })).toMatchObject({ delivery: "NONE" });
  expect(signupAnswers("CUSTOMER", customer)).toEqual({ wouldUse: "YES", orderFrequency: "WEEKLY", categories: [] });
  expect(signupAnswers("CUSTOMER", { ...customer, orders30d: "NONE" })).toMatchObject({ orderFrequency: "RARELY" });
});
