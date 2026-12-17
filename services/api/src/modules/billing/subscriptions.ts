import { and, asc, eq } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { merchants } from "../merchants/schema";
import { getMerchantAccess } from "../merchants/service";
import { subscriptionPayments, subscriptionTerms } from "./schema";

const DEFAULT_MONTHLY_MINOR = 2_500_000;
type Terms = typeof subscriptionTerms.$inferSelect;
type Payment = typeof subscriptionPayments.$inferSelect;

export function subscriptionMonth(now = new Date()): string {
  return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 7);
}

export function nextMonth(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

export function amountForMonth(terms: Terms[], month: string): number | null {
  let amount: number | null = null;
  for (const term of terms) {
    if (term.fromMonth > month) break;
    amount = term.amountMinor;
  }
  return amount;
}

export function byMerchant<T extends { merchantId: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.merchantId);
    if (group) group.push(row);
    else groups.set(row.merchantId, [row]);
  }
  return groups;
}

function monthSummary(terms: Terms[], payments: Payment[], month: string, currentMonth: string) {
  const amountMinor = amountForMonth(terms, month);
  const monthlyPayments = payments.filter((payment) => payment.month === month);
  const paidMinor = monthlyPayments.reduce((total, payment) => total + payment.amountMinor, 0);
  const outstandingMinor = Math.max(0, (amountMinor ?? 0) - paidMinor);
  const status = amountMinor === null ? "NOT_ENROLLED" as const
    : outstandingMinor === 0 ? "PAID" as const
    : month < currentMonth ? "OVERDUE" as const
    : paidMinor > 0 ? "PARTIALLY_PAID" as const : "PENDING" as const;
  return {
    amountMinor, paidMinor, outstandingMinor, status,
    payments: monthlyPayments.map(({ id, amountMinor, reference, createdAt }) => ({
      id, amountMinor, reference, createdAt: createdAt.toISOString(),
    })),
  };
}

async function merchantTerms(db: DbOrTx, merchantId: string) {
  return db.select().from(subscriptionTerms).where(eq(subscriptionTerms.merchantId, merchantId)).orderBy(asc(subscriptionTerms.fromMonth));
}

export async function getMerchantSubscription(db: Db, merchantId: string, userId: string, now = new Date()) {
  await getMerchantAccess(db, merchantId, userId);
  const month = subscriptionMonth(now);
  const [terms, payments] = await Promise.all([
    merchantTerms(db, merchantId),
    db.select().from(subscriptionPayments).where(and(eq(subscriptionPayments.merchantId, merchantId), eq(subscriptionPayments.month, month))),
  ]);
  return { month, ...monthSummary(terms, payments, month, month) };
}

async function lockMerchant(db: DbOrTx, merchantId: string) {
  const [merchant] = await db.select({ id: merchants.id, status: merchants.status }).from(merchants)
    .where(eq(merchants.id, merchantId)).for("update");
  if (!merchant) throw notFound("Comercio");
  return merchant;
}

/** La cuota de este mes de cada comercio adherido. */
export async function currentFees(db: Db, now = new Date()) {
  const month = subscriptionMonth(now);
  const [terms, payments] = await Promise.all([
    db.select().from(subscriptionTerms).orderBy(asc(subscriptionTerms.fromMonth)),
    db.select().from(subscriptionPayments).where(eq(subscriptionPayments.month, month)),
  ]);
  const paymentsByMerchant = byMerchant(payments);
  return new Map(
    [...byMerchant(terms)].flatMap(([id, own]) => {
      const { amountMinor, status } = monthSummary(own, paymentsByMerchant.get(id) ?? [], month, month);
      return amountMinor === null ? [] : [[id, { amountMinor, status }] as const];
    }),
  );
}

/** El acuerdo de un comercio y todos sus meses, el último primero. */
export async function getSubscriptionForAdmin(db: Db, merchantId: string, now = new Date()) {
  const currentMonth = subscriptionMonth(now);
  const [[merchant], terms, payments] = await Promise.all([
    db.select({ id: merchants.id }).from(merchants).where(eq(merchants.id, merchantId)),
    merchantTerms(db, merchantId),
    db.select().from(subscriptionPayments).where(eq(subscriptionPayments.merchantId, merchantId)).orderBy(asc(subscriptionPayments.createdAt)),
  ]);
  if (!merchant) throw notFound("Comercio");
  const months = [];
  for (let month = terms[0]?.fromMonth; month && month <= currentMonth; month = nextMonth(month)) {
    months.unshift({ month, ...monthSummary(terms, payments, month, currentMonth) });
  }
  return { defaultAmountMinor: DEFAULT_MONTHLY_MINOR, enrolled: terms.length > 0, nextAmountMinor: amountForMonth(terms, nextMonth(currentMonth)), months };
}

export async function saveSubscription(db: Db, merchantId: string, amountMinor: number | null, actor: Actor, now = new Date()) {
  const currentMonth = subscriptionMonth(now);
  return db.transaction(async (tx) => {
    const merchant = await lockMerchant(tx, merchantId);
    if (merchant.status !== "APPROVED" && merchant.status !== "SUSPENDED") throw conflict("El comercio todavía no está aprobado.");
    const terms = await merchantTerms(tx, merchantId);
    const fromMonth = terms.length ? nextMonth(currentMonth) : currentMonth;
    const amount = amountMinor ?? DEFAULT_MONTHLY_MINOR;
    await tx.insert(subscriptionTerms).values({ merchantId, fromMonth, amountMinor: amount }).onConflictDoUpdate({
      target: [subscriptionTerms.merchantId, subscriptionTerms.fromMonth],
      set: { amountMinor: amount },
    });
    await recordAudit(tx, actor, { action: "subscription.terms", entityType: "merchant", entityId: merchantId, after: { fromMonth, amountMinor: amount } });
    return { fromMonth };
  });
}

export async function recordSubscriptionPayment(
  db: Db, merchantId: string, input: { id: string; month: string; amountMinor: number; reference?: string | undefined },
  actor: Actor, now = new Date(),
) {
  const currentMonth = subscriptionMonth(now);
  if (input.month > currentMonth) throw badRequest("El mes todavía no empezó.");
  return db.transaction(async (tx) => {
    await lockMerchant(tx, merchantId);
    const [existing] = await tx.select().from(subscriptionPayments).where(eq(subscriptionPayments.id, input.id));
    if (existing) {
      if (existing.merchantId !== merchantId || existing.month !== input.month || existing.amountMinor !== input.amountMinor ||
        existing.reference !== (input.reference ?? null)) throw conflict("Este identificador ya se usó para otro pago.");
      return { id: existing.id };
    }
    const terms = await merchantTerms(tx, merchantId);
    const payments = await tx.select().from(subscriptionPayments).where(and(eq(subscriptionPayments.merchantId, merchantId), eq(subscriptionPayments.month, input.month)));
    const { outstandingMinor } = monthSummary(terms, payments, input.month, currentMonth);
    if (input.amountMinor > outstandingMinor) throw conflict("El pago supera el saldo pendiente de ese mes.");
    const inserted = await tx.insert(subscriptionPayments).values({
      ...input, merchantId, createdBy: actor.userId,
    }).onConflictDoNothing().returning({ id: subscriptionPayments.id });
    if (inserted.length === 0) throw conflict("Este identificador ya se usó para otro pago.");
    await recordAudit(tx, actor, { action: "subscription.payment", entityType: "merchant", entityId: merchantId, after: input });
    return { id: input.id };
  });
}
