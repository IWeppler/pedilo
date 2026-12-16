import { createHash, randomBytes } from "node:crypto";

import { type InterestAudience, type InterestStage, lastWeeks, OrderStatus } from "@pedilo/domain";
import { and, count, countDistinct, desc, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { orders } from "../orders/schema";
import { launchPlanReport } from "./launch-plan";
import { sponsorLinks } from "./schema";
import { interestSummary } from "./service";
import { surveyTotals } from "./surveys";

/** Informe para patrocinadores (ADR 0087): un link privado con totales, nunca con datos de personas. */

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Con menos respuestas, una localidad podría señalar a una persona: se cuentan juntas, sin nombre. */
const MIN_GROUP = 5;

export async function createSponsorLink(
  db: Db,
  input: { label: string; expiresInDays: number; ordersSince?: string | null | undefined; includesPlan?: boolean | undefined },
  actor: Actor,
  now = new Date(),
): Promise<{ id: string; token: string }> {
  const token = randomBytes(24).toString("base64url");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(sponsorLinks)
      .values({
        label: input.label,
        tokenHash: hash(token),
        ordersSince: input.ordersSince ?? null,
        includesPlan: input.includesPlan ?? false,
        expiresAt: new Date(now.getTime() + input.expiresInDays * 86_400_000),
        createdBy: actor.userId!,
      })
      .returning({ id: sponsorLinks.id });
    await recordAudit(tx, actor, { action: "sponsor_link.created", entityType: "sponsor_link", entityId: row!.id, after: { label: input.label } });
    return { id: row!.id, token };
  });
}

export async function listSponsorLinks(db: Db, now = new Date()) {
  const rows = await db.select().from(sponsorLinks).orderBy(desc(sponsorLinks.createdAt)).limit(100);
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    ordersSince: r.ordersSince,
    includesPlan: r.includesPlan,
    active: !r.revokedAt && r.expiresAt > now,
    expiresAt: r.expiresAt.toISOString(),
    lastViewedAt: r.lastViewedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function revokeSponsorLink(db: Db, id: string, actor: Actor, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(sponsorLinks)
      .set({ revokedAt: now })
      .where(and(eq(sponsorLinks.id, id), isNull(sponsorLinks.revokedAt)))
      .returning({ id: sponsorLinks.id });
    if (!row) throw notFound("Link");
    await recordAudit(tx, actor, { action: "sponsor_link.revoked", entityType: "sponsor_link", entityId: id });
  });
}

export async function sponsorReport(db: Db, token: string, now = new Date()) {
  const [link] = await db
    .update(sponsorLinks)
    .set({ lastViewedAt: now })
    .where(and(eq(sponsorLinks.tokenHash, hash(token)), isNull(sponsorLinks.revokedAt), gt(sponsorLinks.expiresAt, now)))
    .returning();
  if (!link) throw notFound("Informe");
  const { totals, stages, weeks, wouldUse, categories, merchantCategories, cities } = await interestSummary(db, now);
  const [customerSurvey, merchantSurvey] = await Promise.all([surveyTotals(db, "CUSTOMER"), surveyTotals(db, "MERCHANT")]);
  const enough = ({ totals: t }: typeof customerSurvey) => (t.total >= MIN_GROUP ? t : null);
  const shown = cities.filter((c) => c.count >= MIN_GROUP);
  const progress = (audience: InterestAudience) => {
    const from = (...list: InterestStage[]) => list.reduce((n, s) => n + stages[audience][s], 0);
    return {
      signups: totals[audience],
      contacted: from("CONTACTED", "MEETING", "JOINED"),
      meeting: from("MEETING", "JOINED"),
      joined: from("JOINED"),
    };
  };
  return {
    label: link.label,
    generatedAt: now.toISOString(),
    plan: link.includesPlan ? await launchPlanReport(db, now) : null,
    declared: {
      totals,
      weeks,
      wouldUse,
      categories,
      merchantCategories,
      cities: shown,
      otherCities: cities.reduce((n, c) => n + c.count, 0) - shown.reduce((n, c) => n + c.count, 0),
      surveys: { CUSTOMER: enough(customerSurvey), MERCHANT: enough(merchantSurvey) },
      progress: { MERCHANT: progress("MERCHANT"), COURIER: progress("COURIER") },
    },
    actual: link.ordersSince ? await actualUse(db, link.ordersSince, now) : null,
  };
}

/** Pedidos entregados o retirados desde un día: lo que pasó de verdad. */
async function actualUse(db: Db, since: string, now: Date) {
  const completed = and(
    inArray(orders.status, [OrderStatus.DELIVERED, OrderStatus.PICKED_UP]),
    gte(orders.createdAt, new Date(`${since}T00:00:00-03:00`)),
  );
  const week = sql<string>`to_char(date_trunc('week', ${orders.createdAt} AT TIME ZONE 'America/Argentina/Buenos_Aires'), 'YYYY-MM-DD')`;
  const perCustomer = db
    .select({ customer: orders.customerUserId, n: count().as("n") })
    .from(orders)
    .where(completed)
    .groupBy(orders.customerUserId)
    .as("per_customer");
  const [[totals], [repeat], byWeek] = await Promise.all([
    db.select({ n: count(), customers: countDistinct(orders.customerUserId), merchants: countDistinct(orders.merchantId) }).from(orders).where(completed),
    db.select({ n: count() }).from(perCustomer).where(and(gt(perCustomer.n, 1), sql`${perCustomer.customer} IS NOT NULL`)),
    db.select({ week, n: count() }).from(orders).where(completed).groupBy(week),
  ]);
  const counts = new Map(byWeek.map((w) => [w.week, w.n]));
  return {
    since,
    completedOrders: totals!.n,
    customers: totals!.customers,
    repeatCustomers: repeat!.n,
    merchants: totals!.merchants,
    weeks: lastWeeks(12, now).map((w) => ({ week: w, orders: counts.get(w) ?? 0 })),
  };
}
