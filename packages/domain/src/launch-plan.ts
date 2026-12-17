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
  CUSTOMERS_SURVEYED: "Clientes encuestados",
  CUSTOMER_CONTACTS: "Clientes que dejaron su contacto",
  MERCHANTS_INTERESTED: "Comercios interesados",
  MERCHANTS_JOINED: "Comercios aprobados",
  MERCHANTS_READY: "Comercios listos para vender",
  COURIERS_JOINED: "Repartidores aprobados",
  ORDERS_PER_DAY: "Pedidos completados por día",
  ACTIVE_MERCHANTS: "Comercios con 10 pedidos o más en dos semanas",
  REPEAT_RATE: "Volvieron a pedir sin cupón en 14 días",
  COST_PER_BUYER: "Costo de conseguir un comprador",
  PROBLEM_RATE: "Pedidos cancelados o con reclamo",
  PAYING_MERCHANTS: "Comercios que pagaron la cuota",
} as const;
export type GoalMetric = keyof typeof GOAL_METRIC_LABELS;
const LOWER_IS_BETTER: readonly GoalMetric[] = ["COST_PER_BUYER", "PROBLEM_RATE"];
/** En estas metas, menos es mejor. */
export const lowerIsBetter = (metric: GoalMetric): boolean => LOWER_IS_BETTER.includes(metric);
const PERCENT: readonly GoalMetric[] = ["REPEAT_RATE", "PROBLEM_RATE"];
/** Cómo se guarda y se muestra: los porcentajes van de 0 a 1 y la plata, en centavos. */
export const goalUnit = (metric: GoalMetric): "percent" | "money" | "number" =>
  metric === "COST_PER_BUYER" ? "money" : PERCENT.includes(metric) ? "percent" : "number";
export type GoalStatus = "NO_DATA" | "MET" | "CLOSE" | "ALERT";

const GOAL_RESULT: Record<GoalStatus, string> = { NO_DATA: "Sin datos", MET: "Se cumplió", CLOSE: "Quedó cerca", ALERT: "No se cumplió" };
/** Con la etapa en curso todavía no hay resultado. */
const GOAL_SO_FAR: Record<GoalStatus, string> = { NO_DATA: "Sin datos", MET: "Se cumple", CLOSE: "Cerca", ALERT: "Todavía lejos" };
export const goalStatusLabel = (status: GoalStatus, stageDone: boolean): string => (stageDone ? GOAL_RESULT : GOAL_SO_FAR)[status];

export const STAGE_DECISION_LABELS = { ADVANCE: "Avanzar", EXTEND: "Extender", STOP: "Frenar" } as const;
export type StageDecisionKind = keyof typeof STAGE_DECISION_LABELS;
export interface StageDecision {
  decision: StageDecisionKind;
  decidedOn: string;
  reason: string;
}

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
  /** La unidad de cada una sale de `goalUnit`. */
  goals: { metric: GoalMetric; goal: number; alert: number }[];
  /** Lo que se decidió, de lo más viejo a lo más nuevo. Extender no cierra la etapa. */
  decisions?: StageDecision[] | undefined;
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
  const lower = lowerIsBetter(metric);
  if (lower ? value <= goal : value >= goal) return "MET";
  return (lower ? value > alert : value < alert) ? "ALERT" : "CLOSE";
}

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);
const lastDecision = (stage: PlanStage) => stage.decisions?.at(-1)?.decision;
/** Ya se decidió avanzar o frenar. Extender deja la decisión para más adelante. */
export const isStageClosed = (stage: PlanStage): boolean => lastDecision(stage) === "ADVANCE" || lastDecision(stage) === "STOP";

/** La primera que todavía no se decidió avanzar: la fecha sola no pasa a la siguiente. */
export function currentStageIndex(stages: PlanStage[]): number {
  const open = stages.findIndex((s) => lastDecision(s) !== "ADVANCE");
  return open === -1 ? stages.length - 1 : open;
}

/** Corre las etapas que se pisan con la anterior. Las que no tienen fecha quedan como están. */
function withoutOverlap(stages: PlanStage[], from: number): PlanStage[] {
  const next = [...stages];
  for (let i = from; i < next.length; i++) {
    const [before, stage] = [next[i - 1]!, next[i]!];
    if (!before.endsOn || !stage.startsOn || stage.startsOn > before.endsOn) break;
    const startsOn = addDays(before.endsOn, 1);
    next[i] = { ...stage, startsOn, endsOn: addDays(startsOn, stage.weeks * 7 - 1) };
  }
  return next;
}

export interface StageDecisionInput {
  decision: StageDecisionKind;
  reason: string;
  /** Avanzar: cuándo empieza la etapa siguiente. Extender: hasta cuándo sigue esta. */
  date: string | null;
}

/** Anota la decisión y acomoda las fechas, para que no queden días sin etapa. */
export function decideStage(plan: LaunchPlan, index: number, input: StageDecisionInput, today: string): { plan: LaunchPlan } | { error: string } {
  const stage = plan.stages[index];
  if (!stage || index !== currentStageIndex(plan.stages)) return { error: "Esa no es la etapa actual." };
  if (!stage.startsOn || stage.startsOn > today) return { error: "Esa etapa todavía no empezó." };
  if (isStageClosed(stage)) return { error: "Ya se decidió qué pasa con esta etapa." };
  const { decision, reason, date } = input;
  const following = plan.stages[index + 1];
  const stages = [...plan.stages];
  const decided = (endsOn: string) => ({ ...stage, endsOn, decisions: [...(stage.decisions ?? []), { decision, decidedOn: today, reason }] });

  if (decision === "EXTEND") {
    if (!date || date < today || (stage.endsOn !== null && date <= stage.endsOn)) return { error: "Elegí una fecha posterior a la de hoy y a la que tenía." };
    stages[index] = decided(date);
  } else if (decision === "ADVANCE" && following) {
    if (!date || date <= stage.startsOn) return { error: "Elegí cuándo empieza la etapa siguiente, después de que empezó esta." };
    stages[index] = decided(addDays(date, -1));
    const keepsEnd = following.endsOn !== null && following.endsOn > date;
    stages[index + 1] = { ...following, startsOn: date, endsOn: keepsEnd ? following.endsOn : addDays(date, following.weeks * 7 - 1) };
    return { plan: { ...plan, stages: withoutOverlap(stages, index + 2) } };
  } else {
    stages[index] = decided(stage.endsOn !== null && stage.endsOn < today ? stage.endsOn : today);
    return { plan: { ...plan, stages } };
  }
  return { plan: { ...plan, stages: withoutOverlap(stages, index + 1) } };
}

/** La etapa donde van las encuestas: la que las mide o, si ninguna lo hace, la primera. */
export const surveyStageIndex = (stages: Pick<PlanStage, "goals">[]): number =>
  Math.max(0, stages.findIndex((s) => s.goals.some((g) => g.metric === "CUSTOMERS_SURVEYED")));

export const hasValidation = (plan: LaunchPlan): boolean => plan.stages.some((s) => s.goals.some((g) => g.metric === "CUSTOMERS_SURVEYED"));

/**
 * Suma la etapa de Validación al principio (ADR 0093), sin presupuesto propio. De paso, los
 * comercios se cuentan cuando están listos para vender y la primera etapa con pedidos mide problemas.
 */
export function withValidation(plan: LaunchPlan): LaunchPlan {
  const opening = plan.stages.findIndex((s) => s.goals.some((g) => g.metric === "ORDERS_PER_DAY"));
  const validation: PlanStage = {
    name: "Validación",
    weeks: 3,
    startsOn: null,
    endsOn: null,
    work: "Compartimos los cuestionarios y visitamos comercios para saber si hay interés.",
    expected: "saber si hay una oportunidad real antes de gastar: quiénes pedirían, qué rubros y qué comercios se sumarían.",
    requestedWhen: "No se pide nada",
    decision: "con menos de 8 comercios interesados no se empieza a gastar en la etapa siguiente.",
    chargesServiceFee: false,
    chargesSubscription: false,
    amounts: { CONTENT: 0, ADS: 0, PROMOS: 0, PRINT: 0, INFRA: 0, TAX: 0 },
    goals: [
      { metric: "CUSTOMERS_SURVEYED", goal: 200, alert: 100 },
      { metric: "CUSTOMER_CONTACTS", goal: 100, alert: 50 },
      { metric: "MERCHANTS_INTERESTED", goal: 15, alert: 8 },
    ],
  };
  const rest = plan.stages.map((s, i) => {
    const measuresReady = s.goals.some((g) => g.metric === "MERCHANTS_READY");
    const goals = s.goals.map((g) => (g.metric === "MERCHANTS_JOINED" && !measuresReady ? { ...g, metric: "MERCHANTS_READY" as const } : g));
    const addsProblems = i === opening && !goals.some((g) => g.metric === "PROBLEM_RATE");
    return { ...s, goals: addsProblems ? [...goals, { metric: "PROBLEM_RATE" as const, goal: 0.05, alert: 0.1 }] : goals };
  });
  return {
    ...plan,
    stages: [validation, ...rest],
    decisionAfterStage: plan.decisionAfterStage + 1,
    scenarios: plan.scenarios.map((s) => ({ ...s, ordersPerDay: [0, ...s.ordersPerDay] })),
  };
}
