import { describe, expect, it } from "vitest";

import { currentStageIndex, decideStage, goalStatus, type LaunchPlan, planTotals, scenarioResults, type StageDecisionInput, withValidation } from "./launch-plan";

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

describe("decidir una etapa", () => {
  const dated: LaunchPlan = {
    ...plan,
    stages: [
      stage({}, { name: "A", startsOn: "2026-11-01", endsOn: "2026-11-28", decisions: [{ decision: "ADVANCE", decidedOn: "2026-11-28", reason: "" }] }),
      stage({}, { name: "B", startsOn: "2026-11-29", endsOn: "2026-12-26" }),
      stage({}, { name: "C", startsOn: "2026-12-27", endsOn: "2027-01-23" }),
    ],
  };
  const decide = (input: Partial<StageDecisionInput>, today: string, index = 1, from = dated) => {
    const result = decideStage(from, index, { decision: "ADVANCE", reason: "Motivo", date: null, ...input }, today);
    return "error" in result ? result.error : result.plan.stages.map((s) => [s.startsOn, s.endsOn, s.decisions?.map((d) => d.decision).join() ?? ""]);
  };

  it("avanzar cierra la etapa el día antes de que empiece la siguiente", () => {
    expect(decide({ date: "2027-02-01" }, "2027-01-20", 2)).toBe("Esa no es la etapa actual.");
    expect(decide({ date: "2026-12-21" }, "2026-12-20")).toEqual([
      ["2026-11-01", "2026-11-28", "ADVANCE"],
      ["2026-11-29", "2026-12-20", "ADVANCE"],
      ["2026-12-21", "2027-01-23", ""],
    ]);
    expect(decide({ date: null }, "2026-12-20")).toMatch(/Elegí cuándo/);
  });

  it("extender corre las etapas que se pisan, y se puede volver a decidir", () => {
    const stages = decide({ decision: "EXTEND", date: "2027-01-09" }, "2026-12-20");
    expect(stages).toEqual([
      ["2026-11-01", "2026-11-28", "ADVANCE"],
      ["2026-11-29", "2027-01-09", "EXTEND"],
      ["2027-01-10", "2027-02-06", ""],
    ]);
    expect(decide({ decision: "EXTEND", date: "2026-12-22" }, "2026-12-20")).toMatch(/Elegí una fecha/);
    const extended = decideStage(dated, 1, { decision: "EXTEND", reason: "x", date: "2027-01-09" }, "2026-12-20");
    expect("plan" in extended && decide({ date: "2027-01-12" }, "2027-01-11", 1, extended.plan)).toContainEqual(["2026-11-29", "2027-01-11", "EXTEND,ADVANCE"]);
  });

  it("frenar la termina hoy y no deja decidir de nuevo", () => {
    const stopped = decideStage(dated, 1, { decision: "STOP", reason: "x", date: null }, "2026-12-20");
    if ("error" in stopped) throw new Error(stopped.error);
    expect(stopped.plan.stages[1]!.endsOn).toBe("2026-12-20");
    expect(decide({ date: "2026-12-22" }, "2026-12-21", 1, stopped.plan)).toMatch(/Ya se decidió/);
  });

  it("sin empezar no se decide, y la fecha sola no pasa de etapa", () => {
    expect(decide({ date: "2026-12-01" }, "2026-11-01", 0, plan)).toMatch(/no empezó/);
    expect(currentStageIndex(plan.stages)).toBe(0);
    expect(currentStageIndex(dated.stages)).toBe(1);
    expect(currentStageIndex([dated.stages[0]!])).toBe(0);
  });
});

describe("sumar la etapa de Validación", () => {
  it("no cambia la plata, corre lo que se cuenta por etapa y mide comercios listos", () => {
    const before: LaunchPlan = {
      ...plan,
      stages: [
        { ...plan.stages[0]!, goals: [{ metric: "MERCHANTS_JOINED", goal: 8, alert: 5 }] },
        { ...plan.stages[1]!, goals: [{ metric: "ORDERS_PER_DAY", goal: 8, alert: 4 }] },
        { ...plan.stages[2]!, goals: [{ metric: "ORDERS_PER_DAY", goal: 18, alert: 10 }] },
      ],
      scenarios: [{ name: "Medio", ordersPerDay: [0, 1, 2], payingMerchants: 2 }],
    };
    const after = withValidation(before);
    expect(planTotals(after)).toMatchObject({ totalMinor: 1600, untilDecisionMinor: 500, ownMinor: 1300 });
    expect(scenarioResults(after)).toEqual(scenarioResults(before));
    expect(after.stages.map((s) => s.goals.map((g) => g.metric))).toEqual([
      ["CUSTOMERS_SURVEYED", "CUSTOMER_CONTACTS", "MERCHANTS_INTERESTED"],
      ["MERCHANTS_READY"],
      ["ORDERS_PER_DAY", "PROBLEM_RATE"],
      ["ORDERS_PER_DAY"],
    ]);
  });

  it("en los pedidos con problemas, menos es mejor", () => {
    expect([0.05, 0.08, 0.2].map((v) => goalStatus("PROBLEM_RATE", v, 0.05, 0.1))).toEqual(["MET", "CLOSE", "ALERT"]);
  });
});
