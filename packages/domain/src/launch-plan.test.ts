import { describe, expect, it } from "vitest";

import { goalStatus, type LaunchPlan, planTotals, scenarioResults } from "./launch-plan";

const stage = (amounts: Partial<LaunchPlan["stages"][number]["amounts"]>, extra: Partial<LaunchPlan["stages"][number]> = {}) => ({
  name: "Etapa",
  weeks: 4,
  startsOn: null,
  endsOn: null,
  work: "",
  expected: "",
  requestedWhen: "",
  decision: "",
  chargesServiceFee: false,
  chargesSubscription: false,
  amounts: { CONTENT: 0, INFRA: 0, TAX: 0, PRINT: 0, ADS: 0, PROMOS: 0, ...amounts },
  goals: [],
  ...extra,
});
const plan: LaunchPlan = {
  stages: [stage({ INFRA: 1000, ADS: 500 }), stage({ PROMOS: 700 }, { chargesServiceFee: true }), stage({ TAX: 300 }, { chargesServiceFee: true, chargesSubscription: true })],
  decisionAfterStage: 1,
  ownCategories: ["INFRA", "TAX"],
  usdRateMinor: 170_000,
  reserveMinor: 400,
  fixedMonthlyMinor: 1000,
  serviceFeeMinor: 10,
  subscriptionMinor: 500,
  charges: [],
  scenarios: [],
  pending: [],
  assumptions: [],
};

describe("plan de inversión", () => {
  it("separa lo que se pide de lo que se paga aparte, y acumula solo lo que se pide", () => {
    expect(planTotals(plan)).toEqual({
      stages: [
        { budgetMinor: 500, ownMinor: 1000, cumulativeMinor: 500 },
        { budgetMinor: 700, ownMinor: 0, cumulativeMinor: 1200 },
        { budgetMinor: 0, ownMinor: 300, cumulativeMinor: 1200 },
      ],
      untilDecisionMinor: 500,
      investedMinor: 1200,
      ownMinor: 1300,
      totalMinor: 1600,
    });
  });

  it("calcula los ingresos de un escenario y en cuántos meses se recupera la plata", () => {
    const [result] = scenarioResults({ ...plan, scenarios: [{ name: "Medio", ordersPerDay: [0, 1, 2], payingMerchants: 2 }] });
    // Etapa 2: 1 × 28 × 10 = 280. Etapa 3: 2 × 28 × 10 + 2 × 500 = 1560.
    // Después, por mes: 2 × 30 × 10 + 1000 − 1000 = 600.
    // Vuelve lo invertido (1200) durante el plan; todo lo gastado (2500), después: 660 / 600.
    expect(result).toEqual({ name: "Medio", incomeMinor: 1840, monthlyMinor: 600, recoveryMonths: 0, recoveryAllMonths: 2 });
  });

  it("si por mes no queda plata, o tardaría más de cinco años, no se recupera", () => {
    const results = scenarioResults({
      ...plan,
      scenarios: [
        { name: "Pierde", ordersPerDay: [0, 1, 1], payingMerchants: 0 },
        { name: "Casi nada", ordersPerDay: [0, 0, 0.004], payingMerchants: 2 },
        { name: "Pierde más", ordersPerDay: [0, 0, 0], payingMerchants: 1 },
      ],
    });
    expect(results.map((r) => r.recoveryAllMonths)).toEqual([null, null, null]);
  });

  it("compara con la meta y con la alerta; en el costo, menos es mejor", () => {
    expect(goalStatus("ORDERS_PER_DAY", 8, 8, 4)).toBe("MET");
    expect(goalStatus("ORDERS_PER_DAY", 5, 8, 4)).toBe("CLOSE");
    expect(goalStatus("ORDERS_PER_DAY", 3.9, 8, 4)).toBe("ALERT");
    expect(goalStatus("COST_PER_BUYER", 7000, 7500, 12000)).toBe("MET");
    expect(goalStatus("COST_PER_BUYER", 12001, 7500, 12000)).toBe("ALERT");
    expect(goalStatus("REPEAT_RATE", null, 0.25, 0.1)).toBe("NO_DATA");
  });
});
