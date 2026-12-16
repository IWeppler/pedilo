import { describe, expect, it } from "vitest";

import { checkSurvey, lostPerMonthMinor, requestedMerchants, signupAnswers, surveyScreens } from "./surveys";

const merchant = {
  businessName: "Pizzería Luis",
  category: "FOOD",
  role: "OWNER",
  channels: ["WHATSAPP", "PHONE"],
  weeklyOrders: "UP_TO_50",
  menuPlace: "ON_REQUEST",
  manualWork: ["SEND_MENU", "CHECK_TRANSFERS"],
  lostOrders: 3,
  ticketMinor: 1_200_000,
  lostReasons: ["NO_COURIER"],
  delivery: "HIRED",
  peakDelivery: "SOMETIMES",
  value: ["NEW_CUSTOMERS"],
  price: "MAYBE",
  nextStep: "DEMO",
};
const customer = {
  orders30d: "THREE_TO_FIVE",
  knewMerchant: "NO",
  searchedIn: "INSTAGRAM",
  problems: ["SLOW_REPLY"],
  outcome: "OTHER_MERCHANT",
  useful: ["PRICES"],
  nextOrder: "YES",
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
    expect(ids("CUSTOMER", { orders30d: "SIX_OR_MORE" })).toContain("last-order");
    expect(ids("MERCHANT", { weeklyOrders: "NONE" })).not.toContain("lost");
    expect(ids("MERCHANT", { weeklyOrders: "UP_TO_20" })).toContain("lost");
  });

  it("descarta lo que no corresponde: preguntas ocultas, claves y opciones inventadas", () => {
    const result = checkSurvey("CUSTOMER", { ...customer, orders30d: "NONE", otra: "x" });
    expect(result).toEqual({ ok: true, answers: { orders30d: "NONE", useful: ["PRICES"], nextOrder: "YES", phoneOs: "ANDROID" } });
    expect(checkSurvey("CUSTOMER", { ...customer, nextOrder: "QUIZAS" })).toMatchObject({ ok: false, errors: { nextOrder: "Elegí una opción." } });
  });

  it("dice qué falta y respeta el máximo de opciones", () => {
    expect(checkSurvey("MERCHANT", { ...merchant, businessName: " ", price: undefined, value: ["NEW_CUSTOMERS", "FULL_ORDERS", "PAID"] })).toEqual({
      ok: false,
      errors: { businessName: "Completá este dato.", price: "Elegí una opción.", value: "Elegí hasta 2." },
    });
    expect(checkSurvey("MERCHANT", { ...merchant, lostOrders: -1 })).toMatchObject({ ok: false, errors: { lostOrders: expect.any(String) } });
    expect(checkSurvey("MERCHANT", { ...merchant, lostOrders: 2.5 })).toMatchObject({ ok: false });
  });

  it("«Nada de esto» no se combina con otras opciones", () => {
    expect(checkSurvey("MERCHANT", { ...merchant, manualWork: ["NONE", "SEND_MENU"] })).toMatchObject({ ok: false, errors: { manualWork: expect.any(String) } });
    expect(checkSurvey("MERCHANT", { ...merchant, manualWork: ["NONE"] })).toMatchObject({ ok: true });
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

it("junta los comercios pedidos aunque estén escritos distinto, uno por persona", () => {
  expect(requestedMerchants(["Pizzería Luis, Heladería Sol", "pizzeria  luis y helados\nPizzería Luis", "PIZZERIA LUIS."])).toEqual([
    { name: "Pizzería Luis", count: 3 },
    { name: "Heladería Sol", count: 1 },
    { name: "pizzeria luis y helados", count: 1 },
  ]);
});

it("quien deja sus datos entra a «Interesados» con respuestas equivalentes", () => {
  expect(signupAnswers("MERCHANT", merchant)).toEqual({ businessName: "Pizzería Luis", category: "FOOD", delivery: "HIRED", weeklyOrders: "UP_TO_50" });
  expect(signupAnswers("MERCHANT", { ...merchant, weeklyOrders: "NONE", delivery: undefined })).toMatchObject({ delivery: "NONE" });
  expect(signupAnswers("CUSTOMER", customer)).toEqual({ wouldUse: "YES", orderFrequency: "WEEKLY", categories: [] });
  expect(signupAnswers("CUSTOMER", { ...customer, orders30d: "NONE" })).toMatchObject({ orderFrequency: "RARELY" });
});
