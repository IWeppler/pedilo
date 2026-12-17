import {
  currentStageIndex,
  decideStage,
  type ExpenseCategory,
  goalStatus,
  type GoalMetric,
  isStageClosed,
  type LaunchPlan,
  MerchantStatus,
  OrderStatus,
  type PaidBy,
  planTotals,
  scenarioResults,
  type StageDecisionInput,
  weekStart,
} from "@pedilo/domain";
import { and, count, desc, eq, exists, gte, inArray, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { conflict, notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { subscriptionPayments } from "../billing/schema";
import { claims } from "../claims/schema";
import { courierProfiles } from "../deliveries/schema";
import { products } from "../menu/schema";
import { branches, businessHours, merchants } from "../merchants/schema";
import { merchantListedCondition } from "../merchants/service";
import { orderEvents, orders } from "../orders/schema";
import { respondents } from "./results";
import { interestSignups, launchExpenses, launchPlan } from "./schema";

/** Plan de inversión del lanzamiento y lo que pasó de verdad en cada etapa (ADR 0088). */

const DAY_MS = 86_400_000;
const startOf = (day: string) => new Date(`${day}T00:00:00-03:00`).getTime();
const REPEAT_DAYS = 14;
const COMPLETED = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
const FAILED = [OrderStatus.CANCELLED, OrderStatus.REJECTED, OrderStatus.EXPIRED, OrderStatus.DELIVERY_FAILED];
const todayInArgentina = (now: Date) => new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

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

/** Avanzar, extender o frenar la etapa actual. Acomoda las fechas del plan. */
export async function decideLaunchStage(db: Db, index: number, input: StageDecisionInput, actor: Actor, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(launchPlan).for("update");
    if (!row) throw notFound("Plan");
    const result = decideStage(row.content, index, input, todayInArgentina(now));
    if ("error" in result) throw conflict(result.error, { reason: "INVALID_STAGE_DECISION" });
    await tx.update(launchPlan).set({ content: result.plan });
    await recordAudit(tx, actor, { action: "launch_plan.stage_decided", entityType: "launch_plan", entityId: "1", after: { stage: index, ...input } });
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

/** Pedidos completados por semana, con las semanas sin pedidos. */
function salesByWeek(list: { createdAt: Date }[], from: number, until: number) {
  const weeks = new Map<string, number>();
  for (let at = Date.parse(weekStart(new Date(from))); at <= Date.parse(weekStart(new Date(until - 1))); at += 7 * DAY_MS) weeks.set(new Date(at).toISOString().slice(0, 10), 0);
  for (const o of list) weeks.set(weekStart(o.createdAt), (weeks.get(weekStart(o.createdAt)) ?? 0) + 1);
  return [...weeks].map(([week, total]) => ({ week, total }));
}

/** Quiénes ya pueden trabajar con Voyya hoy. */
export async function approvedCounts(db: Db) {
  const [[m], [c]] = await Promise.all([
    db.select({ n: count() }).from(merchants).where(eq(merchants.status, MerchantStatus.APPROVED)),
    db.select({ n: count() }).from(courierProfiles).where(eq(courierProfiles.status, "APPROVED")),
  ]);
  return { merchants: m!.n, couriers: c!.n };
}

/** Qué les falta a los comercios aprobados para poder vender hoy. */
export async function merchantSetup(db: Db) {
  const anyOf = (condition: ReturnType<typeof exists>) => sql<boolean>`${condition}`;
  const [rows, listed] = await Promise.all([
    db
      .select({
        id: merchants.id,
        menu: anyOf(exists(db.select({ one: sql`1` }).from(products).where(and(eq(products.merchantId, merchants.id), eq(products.active, true), eq(products.available, true))))),
        hours: anyOf(
          exists(
            db
              .select({ one: sql`1` })
              .from(businessHours)
              .innerJoin(branches, eq(branches.id, businessHours.branchId))
              .where(and(eq(branches.merchantId, merchants.id), eq(branches.active, true))),
          ),
        ),
      })
      .from(merchants)
      .where(eq(merchants.status, MerchantStatus.APPROVED)),
    db.select({ id: merchants.id }).from(merchants).where(await merchantListedCondition(db)),
  ]);
  const visible = new Set(listed.map((m) => m.id));
  return {
    approved: rows.length,
    ready: rows.filter((m) => m.menu && m.hours && visible.has(m.id)).length,
    withoutMenu: rows.filter((m) => !m.menu).length,
    withoutHours: rows.filter((m) => !m.hours).length,
    hidden: rows.filter((m) => !visible.has(m.id)).length,
  };
}

/** El plan con sus cuentas y, en las etapas que ya empezaron, los números reales. */
export async function launchPlanReport(db: Db, now = new Date()) {
  const { plan, expenses } = await getLaunchPlan(db);
  if (!plan) return null;
  const totals = planTotals(plan);
  const opening = plan.stages.filter((s) => s.startsOn && s.goals.some((g) => g.metric === "ORDERS_PER_DAY")).map((s) => s.startsOn!).sort()[0];
  const [sold, payments, approved, setup, people, signups, failed, claimed] = await Promise.all([
    // Solo desde que abre el piloto: los pedidos de prueba de antes no cuentan como compras.
    opening
      ? db
          .select({
            id: orders.id,
            user: orders.customerUserId,
            phone: orders.customerPhone,
            merchantId: orders.merchantId,
            createdAt: orders.createdAt,
            promoMinor: orders.platformDiscountMinor,
            feeMinor: orders.serviceFeeMinor,
          })
          .from(orders)
          .where(and(inArray(orders.status, COMPLETED), gte(orders.createdAt, new Date(startOf(opening)))))
          .orderBy(orders.createdAt)
      : [],
    db.select({ merchantId: subscriptionPayments.merchantId, amountMinor: subscriptionPayments.amountMinor, createdAt: subscriptionPayments.createdAt }).from(subscriptionPayments),
    approvedCounts(db),
    merchantSetup(db),
    respondents(db),
    db.select({ audience: interestSignups.audience, createdAt: interestSignups.createdAt }).from(interestSignups),
    // Los que le llegaron al comercio y no se completaron. Un pago que nunca se confirmó no cuenta.
    opening
      ? db
          .select({ createdAt: orders.createdAt })
          .from(orders)
          .where(
            and(
              inArray(orders.status, FAILED),
              gte(orders.createdAt, new Date(startOf(opening))),
              exists(db.select({ one: sql`1` }).from(orderEvents).where(and(eq(orderEvents.orderId, orders.id), eq(orderEvents.toStatus, OrderStatus.PLACED)))),
            ),
          )
      : [],
    db.selectDistinct({ orderId: claims.orderId }).from(claims),
  ]);
  const withClaim = new Set(claimed.map((c) => c.orderId));
  const current = currentStageIndex(plan.stages);
  const sales = sold.map((o) => ({ ...o, at: o.createdAt.getTime(), buyer: o.user ?? o.phone }));
  const byBuyer = groupBy(sales, (o) => o.buyer);

  const stages = plan.stages.map((stage, i) => {
    const from = stage.startsOn ? startOf(stage.startsOn) : Infinity;
    const planned = stage.endsOn ? startOf(stage.endsOn) + DAY_MS : Infinity;
    // Si venció y nadie decidió, lo que pasa sigue contando en ella: si no, esos gastos no estarían en ninguna etapa.
    const undecided = i === current && !isStageClosed(stage);
    const until = undecided ? now.getTime() : Math.min(planned, now.getTime());
    // La etapa siguiente no empieza hasta que se decide avanzar, aunque ya haya llegado su fecha.
    const started = i <= current && from <= now.getTime();
    const within = (at: number) => at >= from && at < until;
    const mine = sales.filter((o) => within(o.at));
    const recent = mine.filter((o) => o.at >= until - 14 * DAY_MS);
    const lost = failed.filter((o) => within(o.createdAt.getTime())).length;
    // Las encuestas cuentan desde siempre hasta que termina la etapa: pudieron empezar antes.
    const upTo = (list: { createdAt: Date }[]) => list.filter((x) => x.createdAt.getTime() < until).length;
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

    const value: Record<GoalMetric, () => number | null> = {
      CUSTOMERS_SURVEYED: () => upTo(people.filter((p) => p.audience === "CUSTOMER")),
      CUSTOMER_CONTACTS: () => upTo(signups.filter((s) => s.audience === "CUSTOMER")),
      MERCHANTS_INTERESTED: () => upTo(signups.filter((s) => s.audience === "MERCHANT")),
      MERCHANTS_JOINED: () => approved.merchants,
      MERCHANTS_READY: () => setup.ready,
      COURIERS_JOINED: () => approved.couriers,
      ORDERS_PER_DAY: () => recent.length / Math.min(14, Math.max(1, Math.ceil((until - from) / DAY_MS))),
      ACTIVE_MERCHANTS: () => [...groupBy(recent, (o) => o.merchantId).values()].filter((l) => l.length >= ACTIVE_MERCHANT_ORDERS).length,
      REPEAT_RATE: () => (ripe.length ? returned.length / ripe.length : null),
      COST_PER_BUYER: () => (buyersSoFar ? acquisitionMinor / buyersSoFar : null),
      PROBLEM_RATE: () => (mine.length + lost ? (lost + mine.filter((o) => withClaim.has(o.id)).length) / (mine.length + lost) : null),
      PAYING_MERCHANTS: () => new Set(payments.filter((p) => within(p.createdAt.getTime())).map((p) => p.merchantId)).size,
    };
    const state = !started ? ("PLANNED" as const) : planned <= now.getTime() ? ("DONE" as const) : ("RUNNING" as const);
    const ownPromos = plan.ownCategories.includes("PROMOS");
    const spentBy = (who: PaidBy) =>
      started ? spent(expenses.filter((e) => e.paidBy === who && within(startOf(e.spentOn))), (who === "OWN") === ownPromos ? mine : []) : 0;
    return {
      ...stage,
      ...totals.stages[i]!,
      decisions: stage.decisions ?? [],
      state,
      needsDecision: undecided && state === "DONE",
      sales: { orders: mine.length, buyers: groupBy(mine, (o) => o.buyer).size, newBuyers: firsts.length, weeks: started ? salesByWeek(mine, from, until) : [] },
      spentMinor: spentBy("INVESTOR"),
      ownSpentMinor: spentBy("OWN"),
      incomeMinor: started
        ? mine.reduce((n, o) => n + o.feeMinor, 0) + payments.filter((p) => within(p.createdAt.getTime())).reduce((n, p) => n + p.amountMinor, 0)
        : 0,
      goals: stage.goals.map((g) => {
        const measured = started ? value[g.metric]() : null;
        return { ...g, value: measured, status: goalStatus(g.metric, measured, g.goal, g.alert) };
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
    currentStage: current,
    reserveMinor: plan.reserveMinor,
    stages,
    charges: plan.charges,
    scenarios: scenarioResults(plan),
    pending: plan.pending,
    assumptions: plan.assumptions,
  };
}
