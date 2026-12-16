/**
 * Plan de inversión del lanzamiento (ADR 0088). Acá está la forma y las cuentas; los montos y los
 * textos se cargan desde el admin y viven en la base: el repositorio es público.
 */
export const PLAN_CATEGORY_LABELS = {
  CONTENT: "Contenido y manejo de redes",
  ADS: "Pauta en redes",
  PROMOS: "Promociones en la app",
  PRINT: "Publicidad física",
  INFRA: "Servicios y tiendas de apps",
  TAX: "Monotributo",
} as const;
export type PlanCategory = keyof typeof PLAN_CATEGORY_LABELS;
export const PLAN_CATEGORIES = Object.keys(PLAN_CATEGORY_LABELS) as PlanCategory[];

/** Las promociones no se cargan como gasto: salen de los pedidos. */
export const EXPENSE_CATEGORY_LABELS = {
  CONTENT: PLAN_CATEGORY_LABELS.CONTENT,
  ADS: PLAN_CATEGORY_LABELS.ADS,
  PRINT: PLAN_CATEGORY_LABELS.PRINT,
  INFRA: PLAN_CATEGORY_LABELS.INFRA,
  TAX: PLAN_CATEGORY_LABELS.TAX,
  OTHER: "Otro",
} as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORY_LABELS;

/** Quién puso la plata de un gasto: el inversor o quien lleva Voyya. */
export const PAID_BY_LABELS = { INVESTOR: "La inversión", OWN: "Yo" } as const;
export type PaidBy = keyof typeof PAID_BY_LABELS;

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
  /** Lo que no se le pide al inversor. Se muestra igual, para saber cuánto cuesta todo. */
  ownCategories: PlanCategory[];
  /** Pesos por dólar (en centavos), para ver los montos en las dos monedas. */
  usdRateMinor: number;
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

/** `budgetMinor`, `cumulativeMinor` y `totalMinor` son lo que se pide; `ownMinor` va aparte. */
export function planTotals(plan: LaunchPlan) {
  let cumulativeMinor = 0;
  const stages = plan.stages.map((stage) => {
    const sum = (own: boolean) => PLAN_CATEGORIES.reduce((n, c) => (plan.ownCategories.includes(c) === own ? n + stage.amounts[c] : n), 0);
    const budgetMinor = sum(false);
    cumulativeMinor += budgetMinor;
    return { budgetMinor, ownMinor: sum(true), cumulativeMinor };
  });
  return {
    stages,
    untilDecisionMinor: stages[plan.decisionAfterStage - 1]?.cumulativeMinor ?? cumulativeMinor,
    investedMinor: cumulativeMinor,
    ownMinor: stages.reduce((n, s) => n + s.ownMinor, 0),
    totalMinor: cumulativeMinor + plan.reserveMinor,
  };
}

const MAX_RECOVERY_MONTHS = 60;

/**
 * Ingresos de cada escenario y, si el último ritmo se sostiene, en cuántos meses después del plan
 * vuelve lo invertido y todo lo gastado. No cuenta la reserva.
 */
export function scenarioResults(plan: LaunchPlan) {
  const { investedMinor, ownMinor } = planTotals(plan);
  return plan.scenarios.map(({ name, ordersPerDay, payingMerchants }) => {
    const quotas = payingMerchants * plan.subscriptionMinor;
    const incomeMinor = plan.stages.reduce((sum, stage, i) => {
      const fees = stage.chargesServiceFee ? (ordersPerDay[i] ?? 0) * 7 * stage.weeks * plan.serviceFeeMinor : 0;
      return sum + fees + (stage.chargesSubscription ? quotas * Math.max(1, Math.round(stage.weeks / 4)) : 0);
    }, 0);
    const monthlyMinor = (ordersPerDay.at(-1) ?? 0) * 30 * plan.serviceFeeMinor + quotas - plan.fixedMonthlyMinor;
    const monthsToRecover = (spentMinor: number) => {
      if (incomeMinor >= spentMinor) return 0;
      const months = monthlyMinor > 0 ? Math.ceil((spentMinor - incomeMinor) / monthlyMinor) : Infinity;
      return months <= MAX_RECOVERY_MONTHS ? months : null;
    };
    return {
      name,
      incomeMinor: Math.round(incomeMinor),
      monthlyMinor: Math.round(monthlyMinor),
      recoveryMonths: monthsToRecover(investedMinor),
      recoveryAllMonths: monthsToRecover(investedMinor + ownMinor),
    };
  });
}

export function goalStatus(metric: GoalMetric, value: number | null, goal: number, alert: number): GoalStatus {
  if (value === null) return "NO_DATA";
  const lowerIsBetter = metric === "COST_PER_BUYER";
  if (lowerIsBetter ? value <= goal : value >= goal) return "MET";
  return (lowerIsBetter ? value > alert : value < alert) ? "ALERT" : "CLOSE";
}
