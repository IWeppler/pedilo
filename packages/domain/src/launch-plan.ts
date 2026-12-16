/**
 * Plan de inversión del lanzamiento (ADR 0088). Acá está la forma y las cuentas; los montos y los
 * textos se cargan desde el admin y viven en la base: el repositorio es público.
 */
export const PLAN_CATEGORY_LABELS = {
  ADS: "Publicidad y contenido",
  PROMOS: "Cupones de Voyya",
  PRINT: "Folletería y QR",
  INFRA: "Servicios y tiendas de apps",
  TAX: "Monotributo",
} as const;
export type PlanCategory = keyof typeof PLAN_CATEGORY_LABELS;
export const PLAN_CATEGORIES = Object.keys(PLAN_CATEGORY_LABELS) as PlanCategory[];

/** Los cupones no se cargan como gasto: salen de los pedidos. */
export const EXPENSE_CATEGORY_LABELS = { ADS: "Publicidad y contenido", PRINT: "Folletería y QR", INFRA: "Servicios y tiendas de apps", TAX: "Monotributo", OTHER: "Otro" } as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORY_LABELS;

export const GOAL_METRIC_LABELS = {
  MERCHANTS_JOINED: "Comercios sumados",
  COURIERS_JOINED: "Repartidores sumados",
  ORDERS_PER_DAY: "Pedidos completados por día",
  ACTIVE_MERCHANTS: "Comercios con 10 pedidos o más en dos semanas",
  REPEAT_RATE: "Volvieron a pedir sin cupón en 14 días",
  COST_PER_BUYER: "Costo de conseguir un comprador",
  PAYING_MERCHANTS: "Comercios que pagaron la cuota",
} as const;
export type GoalMetric = keyof typeof GOAL_METRIC_LABELS;
export type GoalStatus = "NO_DATA" | "MET" | "CLOSE" | "ALERT";

export interface PlanStage {
  name: string;
  weeks: number;
  startsOn: string | null;
  endsOn: string | null;
  work: string;
  expected: string;
  requestedWhen: string;
  decision: string;
  chargesServiceFee: boolean;
  chargesSubscription: boolean;
  amounts: Record<PlanCategory, number>;
  /** REPEAT_RATE va de 0 a 1; COST_PER_BUYER, en centavos. */
  goals: { metric: GoalMetric; goal: number; alert: number }[];
}

export interface LaunchPlan {
  stages: PlanStage[];
  /** Al terminar esta etapa (contando desde 1) se decide si se sigue. */
  decisionAfterStage: number;
  reserveMinor: number;
  fixedMonthlyMinor: number;
  serviceFeeMinor: number;
  subscriptionMinor: number;
  charges: { what: string; detail: string }[];
  scenarios: { name: string; ordersPerDay: number[]; payingMerchants: number }[];
  pending: { title: string; detail: string }[];
  assumptions: string[];
}

export function planTotals(plan: LaunchPlan) {
  let cumulativeMinor = 0;
  const stages = plan.stages.map((stage) => {
    const budgetMinor = PLAN_CATEGORIES.reduce((sum, c) => sum + stage.amounts[c], 0);
    cumulativeMinor += budgetMinor;
    return { budgetMinor, cumulativeMinor };
  });
  return {
    stages,
    untilDecisionMinor: stages[plan.decisionAfterStage - 1]?.cumulativeMinor ?? cumulativeMinor,
    spendMinor: cumulativeMinor,
    totalMinor: cumulativeMinor + plan.reserveMinor,
  };
}

const MAX_RECOVERY_MONTHS = 60;

/** Ingresos de cada escenario y, si el último ritmo se sostiene, en cuántos meses vuelve la plata. */
export function scenarioResults(plan: LaunchPlan) {
  const { spendMinor } = planTotals(plan);
  return plan.scenarios.map(({ name, ordersPerDay, payingMerchants }) => {
    const quotas = payingMerchants * plan.subscriptionMinor;
    const incomeMinor = plan.stages.reduce((sum, stage, i) => {
      const fees = stage.chargesServiceFee ? (ordersPerDay[i] ?? 0) * 7 * stage.weeks * plan.serviceFeeMinor : 0;
      return sum + fees + (stage.chargesSubscription ? quotas * Math.max(1, Math.round(stage.weeks / 4)) : 0);
    }, 0);
    const monthlyMinor = (ordersPerDay.at(-1) ?? 0) * 30 * plan.serviceFeeMinor + quotas - plan.fixedMonthlyMinor;
    const months = monthlyMinor > 0 ? Math.max(0, Math.ceil((spendMinor - incomeMinor) / monthlyMinor)) : null;
    return {
      name,
      incomeMinor: Math.round(incomeMinor),
      monthlyMinor: Math.round(monthlyMinor),
      recoveryMonths: months !== null && months <= MAX_RECOVERY_MONTHS ? months : null,
    };
  });
}

export function goalStatus(metric: GoalMetric, value: number | null, goal: number, alert: number): GoalStatus {
  if (value === null) return "NO_DATA";
  const lowerIsBetter = metric === "COST_PER_BUYER";
  if (lowerIsBetter ? value <= goal : value >= goal) return "MET";
  return (lowerIsBetter ? value > alert : value < alert) ? "ALERT" : "CLOSE";
}
