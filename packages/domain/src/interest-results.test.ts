import { describe, expect, it } from "vitest";

import { countAnswers, RESULT_QUESTIONS, resultAnswers } from "./interest-results";
import { surveyQuestions } from "./surveys";

const count = (audience: "CUSTOMER" | "MERCHANT", key: string, people: Parameters<typeof countAnswers>[1]) =>
  countAnswers(audience, people).find((q) => q.key === key)!;

describe("resultados de los formularios", () => {
  it.each(["CUSTOMER", "MERCHANT"] as const)("ninguna pregunta de opciones queda afuera (%s)", (audience) => {
    const shown = RESULT_QUESTIONS[audience].map((q) => q.key);
    // «Pedidos en 30 días» se cuenta como frecuencia, junto con el formulario corto.
    const asked = surveyQuestions(audience).filter((q) => q.type === "choice" && q.key !== "orders30d").map((q) => q.key);
    expect(shown).toEqual(expect.arrayContaining(asked));
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("junta lo que preguntan los dos; si contestó ambos, vale el cuestionario", () => {
    const short = { wouldUse: "NO", orderFrequency: "RARELY", categories: ["FOOD"] };
    expect(resultAnswers("CUSTOMER", short, null)).toMatchObject({ nextOrder: "NO", orderFrequency: "RARELY" });
    expect(resultAnswers("CUSTOMER", short, { nextOrder: "YES", orders30d: "MORE_THAN_TEN" })).toMatchObject({ nextOrder: "YES", orderFrequency: "WEEKLY", categories: ["FOOD"] });
    expect(resultAnswers("CUSTOMER", null, { nextOrder: "YES", orders30d: "NONE" }).orderFrequency).toBe("RARELY");
  });

  it("el comercio sin pedidos a domicilio cuenta como que no hace envíos", () => {
    expect(resultAnswers("MERCHANT", null, { weeklyOrders: "NONE" }).delivery).toBe("NONE");
    expect(resultAnswers("MERCHANT", null, { delivery: "OWN" }).delivery).toBe("OWN");
  });

  it("solo cuenta a quien contestó esa pregunta", () => {
    const people = [{ categories: ["FOOD", "KIOSK"] }, { categories: [] }, {}];
    const categories = count("CUSTOMER", "categories", people);
    expect(categories.answered).toBe(1);
    expect(categories.counts.filter((c) => c.count > 0)).toEqual([{ option: "FOOD", count: 1 }, { option: "KIOSK", count: 1 }]);
  });
});
