import {
  type ExpenseCategory,
  goalStatus,
  type GoalMetric,
  type LaunchPlan,
  OrderStatus,
  type PaidBy,
  planTotals,
  scenarioResults,
} from "@pedilo/domain";
import { and, count, desc, eq, gte, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { subscriptionPayments } from "../billing/schema";
import { orders } from "../orders/schema";
import { interestSignups, launchExpenses, launchPlan } from "./schema";

/** Plan de inversión del lanzamiento y lo que pasó de verdad en cada etapa (ADR 0088). */

const DAY_MS = 86_400_000;
const startOf = (day: string) => new Date(`${day}T00:00:00-03:00`).getTime();
const REPEAT_DAYS = 14;

function groupBy<T>(list: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of list) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}
const ACTIVE_MERCHANT_ORDERS = 10;

export async function getLaunchPlan(db: Db) {
  const [[row], expenses] = await Promise.all([
    db.select().from(launchPlan),
    db.select().from(launchExpenses).orderBy(desc(launchExpenses.spentOn), desc(launchExpenses.createdAt)),
  ]);
  return {
    plan: row?.content ?? null,
    expenses: expenses.map(({ id, spentOn, category, amountMinor, note, paidBy }) => ({ id, spentOn, category, amountMinor, note, paidBy })),
  };
}

export async function saveLaunchPlan(db: Db, content: LaunchPlan, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(launchPlan).values({ id: 1, content }).onConflictDoUpdate({ target: launchPlan.id, set: { content } });
    await recordAudit(tx, actor, { action: "launch_plan.saved", entityType: "launch_plan", entityId: "1" });
  });
}

export async function addLaunchExpense(
  db: Db,
  input: { spentOn: string; category: ExpenseCategory; amountMinor: number; note: string; paidBy: PaidBy },
  actor: Actor,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(launchExpenses).values({ ...input, createdBy: actor.userId! }).returning({ id: launchExpenses.id });
    await recordAudit(tx, actor, { action: "launch_expense.added", entityType: "launch_expense", entityId: row!.id, after: input });
    return { id: row!.id };
  });
}

export async function deleteLaunchExpense(db: Db, id: string, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(launchExpenses).where(eq(launchExpenses.id, id)).returning();
    if (!row) throw notFound("Gasto");
    await recordAudit(tx, actor, {
      action: "launch_expense.deleted",
      entityType: "launch_expense",
      entityId: id,
      before: { spentOn: row.spentOn, category: row.category, amountMinor: row.amountMinor, note: row.note, paidBy: row.paidBy },
    });
  });
}

/** El plan con sus cuentas y, en las etapas que ya empezaron, los números reales. */
export async function launchPlanReport(db: Db, now = new Date()) {
  const { plan, expenses } = await getLaunchPlan(db);
  if (!plan) return null;
  const totals = planTotals(plan);
  const opening = plan.stages.filter((s) => s.startsOn && s.goals.some((g) => g.metric === "ORDERS_PER_DAY")).map((s) => s.startsOn!).sort()[0];
  const [sold, payments, joined] = await Promise.all([
    // Solo desde que abre el piloto: los pedidos de prueba de antes no cuentan como compras.
    opening
      ? db
          .select({
            user: orders.customerUserId,
            phone: orders.customerPhone,
            merchantId: orders.merchantId,
            createdAt: orders.createdAt,
            promoMinor: orders.platformDiscountMinor,
            feeMinor: orders.serviceFeeMinor,
          })
          .from(orders)
          .where(and(inArray(orders.status, [OrderStatus.DELIVERED, OrderStatus.PICKED_UP]), gte(orders.createdAt, new Date(startOf(opening)))))
          .orderBy(orders.createdAt)
      : [],
    db.select({ merchantId: subscriptionPayments.merchantId, amountMinor: subscriptionPayments.amountMinor, createdAt: subscriptionPayments.createdAt }).from(subscriptionPayments),
    db.select({ audience: interestSignups.audience, n: count() }).from(interestSignups).where(eq(interestSignups.stage, "JOINED")).groupBy(interestSignups.audience),
  ]);
  const sales = sold.map((o) => ({ ...o, at: o.createdAt.getTime(), buyer: o.user ?? o.phone }));
  const byBuyer = groupBy(sales, (o) => o.buyer);

  const stages = plan.stages.map((stage, i) => {
    const from = stage.startsOn ? startOf(stage.startsOn) : Infinity;
    const planned = stage.endsOn ? startOf(stage.endsOn) + DAY_MS : Infinity;
    const until = Math.min(planned, now.getTime());
    const started = from <= now.getTime();
    const within = (at: number) => at >= from && at < until;
    const mine = sales.filter((o) => within(o.at));
    const recent = mine.filter((o) => o.at >= until - 14 * DAY_MS);
    const firsts = [...byBuyer.values()].filter((list) => within(list[0]!.at));

    const spent = (list: typeof expenses, promos: typeof sales) =>
      list.reduce((n, e) => n + e.amountMinor, 0) + promos.reduce((n, o) => n + o.promoMinor, 0);
    const acquisitionMinor = spent(
      expenses.filter((e) => ["CONTENT", "ADS", "PRINT"].includes(e.category) && startOf(e.spentOn) < until),
      sales.filter((o) => o.at < until),
    );
    const buyersSoFar = [...byBuyer.values()].filter((list) => list[0]!.at < until).length;
    const ripe = firsts.filter((list) => list[0]!.at + REPEAT_DAYS * DAY_MS <= now.getTime());
    const returned = ripe.filter((list) => list.some((o, n) => n > 0 && o.promoMinor === 0 && o.at <= list[0]!.at + REPEAT_DAYS * DAY_MS));
    const joinedOf = (audience: string) => joined.find((j) => j.audience === audience)?.n ?? 0;

    const value: Record<GoalMetric, () => number | null> = {
      MERCHANTS_JOINED: () => joinedOf("MERCHANT"),
      COURIERS_JOINED: () => joinedOf("COURIER"),
      ORDERS_PER_DAY: () => recent.length / Math.min(14, Math.max(1, Math.ceil((until - from) / DAY_MS))),
      ACTIVE_MERCHANTS: () => [...groupBy(recent, (o) => o.merchantId).values()].filter((l) => l.length >= ACTIVE_MERCHANT_ORDERS).length,
      REPEAT_RATE: () => (ripe.length ? returned.length / ripe.length : null),
      COST_PER_BUYER: () => (buyersSoFar ? acquisitionMinor / buyersSoFar : null),
      PAYING_MERCHANTS: () => new Set(payments.filter((p) => within(p.createdAt.getTime())).map((p) => p.merchantId)).size,
    };
    const ownPromos = plan.ownCategories.includes("PROMOS");
    const spentBy = (who: PaidBy) =>
      started ? spent(expenses.filter((e) => e.paidBy === who && within(startOf(e.spentOn))), (who === "OWN") === ownPromos ? mine : []) : 0;
    return {
      ...stage,
      ...totals.stages[i]!,
      state: !started ? ("PLANNED" as const) : planned <= now.getTime() ? ("DONE" as const) : ("RUNNING" as const),
      spentMinor: spentBy("INVESTOR"),
      ownSpentMinor: spentBy("OWN"),
      incomeMinor: started
        ? mine.reduce((n, o) => n + o.feeMinor, 0) + payments.filter((p) => within(p.createdAt.getTime())).reduce((n, p) => n + p.amountMinor, 0)
        : 0,
      goals: stage.goals.map((g) => {
        const current = started ? value[g.metric]() : null;
        return { ...g, value: current, status: goalStatus(g.metric, current, g.goal, g.alert) };
      }),
    };
  });
  return {
    totalMinor: totals.totalMinor,
    untilDecisionMinor: totals.untilDecisionMinor,
    investedMinor: totals.investedMinor,
    ownMinor: totals.ownMinor,
    ownCategories: plan.ownCategories,
    usdRateMinor: plan.usdRateMinor,
    decisionAfterStage: plan.decisionAfterStage,
    reserveMinor: plan.reserveMinor,
    stages,
    charges: plan.charges,
    scenarios: scenarioResults(plan),
    pending: plan.pending,
    assumptions: plan.assumptions,
  };
}
