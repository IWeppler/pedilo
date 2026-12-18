import { randomUUID } from "node:crypto";

import { billingDebtStart, billingLateness, BillingStage, formatARS } from "@pedilo/domain";
import { and, asc, desc, eq, gt, inArray, isNotNull, or, sum } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { conflict, notFound, serviceUnavailable } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { auditLogs } from "../audit/schema";
import { merchants } from "../merchants/schema";
import { getMerchantAccess } from "../merchants/service";
import { notificationOutbox } from "../notifications/schema";
import type { ProviderPayment } from "../payments/gateway";
import type { PaymentsContext } from "../payments/service";
import {
  BillingCheckoutStatus,
  merchantBillingCheckouts,
  settlementPayments,
  settlements,
  subscriptionPayments,
  subscriptionTerms,
} from "./schema";
import { amountForMonth, byMerchant, nextMonth, subscriptionMonth } from "./subscriptions";

/**
 * Lo que el comercio le debe a Voyya, el link de pago y la mora (ADR 0068).
 *
 * - Deuda: cuotas impagas desde el primer mes adherido hasta el actual, y liquidaciones con saldo.
 * - El link cobra todo junto. Al aprobarse, el pago se reparte de lo más viejo a lo más nuevo.
 * - Mora (`billingLateness`): cuenta desde lo más viejo sin pagar. El día 10 el comercio se pausa:
 *   no aparece en la app ni recibe pedidos, pero el panel sigue andando. Al pagar se levanta sola.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Un link sin usar se reutiliza este rato, si el monto no cambió. */
const CHECKOUT_REUSE_MS = 60 * 60 * 1000;
const CHECKOUT_TTL_MS = DAY_MS;
/** Hasta cuándo se consulta a Mercado Pago por un cobro que no se confirmó. */
const CHECKOUT_SYNC_MS = 3 * DAY_MS;
const REFERENCE_PREFIX = "billing:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** El mes empieza a las 00:00 de Argentina (UTC−3, sin horario de verano). */
const monthStart = (month: string) => new Date(`${month}-01T03:00:00Z`);

type DebtItem =
  | { kind: "SUBSCRIPTION"; month: string; settlementId: null; startsAt: Date; outstandingMinor: number }
  | { kind: "SETTLEMENT"; month: null; settlementId: string; startsAt: Date; outstandingMinor: number };

/** Lo pendiente de un comercio. Bajo su lock si se va a imputar un pago. */
const debtItems = async (db: DbOrTx, merchantId: string, now: Date) => (await debtItemsOf(db, [merchantId], now)).get(merchantId)!;

/** Lo pendiente de cada comercio, lo más viejo primero. */
async function debtItemsOf(db: DbOrTx, merchantIds: string[], now: Date): Promise<Map<string, DebtItem[]>> {
  if (merchantIds.length === 0) return new Map();
  const currentMonth = subscriptionMonth(now);
  const [terms, monthPaid, own, settlementPaid] = await Promise.all([
    db.select().from(subscriptionTerms).where(inArray(subscriptionTerms.merchantId, merchantIds)).orderBy(asc(subscriptionTerms.fromMonth)),
    db
      .select({ merchantId: subscriptionPayments.merchantId, month: subscriptionPayments.month, n: sum(subscriptionPayments.amountMinor).mapWith(Number) })
      .from(subscriptionPayments)
      .where(inArray(subscriptionPayments.merchantId, merchantIds))
      .groupBy(subscriptionPayments.merchantId, subscriptionPayments.month),
    db.select().from(settlements).where(inArray(settlements.merchantId, merchantIds)),
    db
      .select({ id: settlementPayments.settlementId, n: sum(settlementPayments.amountMinor).mapWith(Number) })
      .from(settlementPayments)
      .innerJoin(settlements, eq(settlements.id, settlementPayments.settlementId))
      .where(inArray(settlements.merchantId, merchantIds))
      .groupBy(settlementPayments.settlementId),
  ]);
  const result = new Map<string, DebtItem[]>(merchantIds.map((id) => [id, []]));
  const termsOf = byMerchant(terms);
  const paid = new Map(monthPaid.map((p) => [`${p.merchantId} ${p.month}`, p.n]));
  for (const [merchantId, own] of termsOf) {
    const items = result.get(merchantId)!;
    const enrolledAt = new Date(Math.min(...own.map((t) => t.createdAt.getTime())));
    for (let month = own[0]!.fromMonth; month <= currentMonth; month = nextMonth(month)) {
      const outstandingMinor = (amountForMonth(own, month) ?? 0) - (paid.get(`${merchantId} ${month}`) ?? 0);
      if (outstandingMinor <= 0) continue;
      const start = monthStart(month);
      items.push({ kind: "SUBSCRIPTION", month, settlementId: null, startsAt: start < enrolledAt ? enrolledAt : start, outstandingMinor });
    }
  }
  const paidBySettlement = new Map(settlementPaid.map((p) => [p.id, p.n]));
  for (const s of own) {
    const outstandingMinor = s.totalMinor - (paidBySettlement.get(s.id) ?? 0);
    if (outstandingMinor > 0) result.get(s.merchantId)!.push({ kind: "SETTLEMENT", month: null, settlementId: s.id, startsAt: s.dueAt, outstandingMinor });
  }
  for (const items of result.values()) items.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return result;
}

const totalOf = (items: DebtItem[]) => items.reduce((n, i) => n + i.outstandingMinor, 0);

/** Cuánto debe cada comercio y desde hace cuántos días. */
export async function merchantDebts(db: Db, merchantIds: string[], now = new Date()) {
  const items = await debtItemsOf(db, merchantIds, now);
  return new Map([...items].map(([id, own]) => [id, { totalMinor: totalOf(own), ...latenessOf(own, now) }]));
}

/** Con menos de $10.000 pendientes no hay mora (ADR 0100). `items` va de lo más viejo a lo más nuevo. */
const latenessOf = (items: DebtItem[], now: Date) => billingLateness(billingDebtStart(items), now);

export interface MerchantDebtDto {
  totalMinor: number;
  items: Array<{
    kind: "SUBSCRIPTION" | "SETTLEMENT";
    month: string | null;
    settlementId: string | null;
    startsAt: string;
    outstandingMinor: number;
  }>;
  stage: BillingStage;
  day: number;
  pauseAt: string | null;
  pausedAt: string | null;
  exempt: boolean;
  checkoutAvailable: boolean;
}

async function debtDto(db: DbOrTx, merchantId: string, ctx: PaymentsContext | null, now: Date): Promise<MerchantDebtDto> {
  const [merchant] = await db
    .select({ pausedAt: merchants.billingPausedAt, exempt: merchants.billingPauseExempt })
    .from(merchants)
    .where(eq(merchants.id, merchantId));
  if (!merchant) throw notFound("Comercio");
  const items = await debtItems(db, merchantId, now);
  const lateness = latenessOf(items, now);
  return {
    totalMinor: totalOf(items),
    items: items.map((i) => ({ ...i, startsAt: i.startsAt.toISOString() })),
    stage: lateness.stage,
    day: lateness.day,
    pauseAt: lateness.pauseAt?.toISOString() ?? null,
    pausedAt: merchant.pausedAt?.toISOString() ?? null,
    exempt: merchant.exempt,
    checkoutAvailable: Boolean(ctx?.platformAccessToken),
  };
}

/**
 * Para el panel del comercio. Con `sync`, antes confirma con Mercado Pago los cobros que siguen
 * pendientes (la página de pagos, al volver de pagar; el aviso de cada página no consulta).
 */
export async function getMerchantDebt(
  db: Db,
  ctx: PaymentsContext | null,
  merchantId: string,
  userId: string,
  opts: { sync?: boolean; now?: Date } = {},
) {
  const now = opts.now ?? new Date();
  await getMerchantAccess(db, merchantId, userId);
  if (opts.sync) await syncPendingCheckouts(db, ctx, merchantId, now);
  return debtDto(db, merchantId, ctx, now);
}

export async function getMerchantDebtForAdmin(db: Db, ctx: PaymentsContext | null, merchantId: string, now = new Date()) {
  return debtDto(db, merchantId, ctx, now);
}

// ---------------------------------------------------------------------------
// Link de pago
// ---------------------------------------------------------------------------

/** Crea (o reutiliza) el link de Mercado Pago por todo lo pendiente. */
export async function createBillingCheckout(
  db: Db,
  ctx: PaymentsContext | null,
  merchantId: string,
  userId: string,
  now = new Date(),
): Promise<{ url: string; amountMinor: number }> {
  await getMerchantAccess(db, merchantId, userId);
  const token = ctx?.platformAccessToken;
  if (!ctx || !token) throw serviceUnavailable("Por ahora el pago se coordina con Voyya", { reason: "CHECKOUT_UNAVAILABLE" });
  const amountMinor = totalOf(await debtItems(db, merchantId, now));
  if (amountMinor <= 0) throw conflict("No tenés nada pendiente de pago", { reason: "NOTHING_DUE" });

  const [recent] = await db
    .select()
    .from(merchantBillingCheckouts)
    .where(
      and(
        eq(merchantBillingCheckouts.merchantId, merchantId),
        eq(merchantBillingCheckouts.status, BillingCheckoutStatus.PENDING),
        eq(merchantBillingCheckouts.amountMinor, amountMinor),
        gt(merchantBillingCheckouts.createdAt, new Date(now.getTime() - CHECKOUT_REUSE_MS)),
        isNotNull(merchantBillingCheckouts.checkoutUrl),
      ),
    )
    .orderBy(desc(merchantBillingCheckouts.createdAt))
    .limit(1);
  if (recent) return { url: recent.checkoutUrl!, amountMinor };

  const id = randomUUID();
  const preference = await ctx.gateway.createCheckoutPreference(
    token,
    {
      transactionAmount: amountMinor / 100,
      externalReference: `${REFERENCE_PREFIX}${id}`,
      description: "Cuota y cargos de Voyya",
      notificationUrl: ctx.notificationUrl,
      returnUrl: `${ctx.panelUrl ?? "http://localhost:3000"}/m/${merchantId}/billing?pago=${id}`,
      expiresAt: new Date(now.getTime() + CHECKOUT_TTL_MS),
    },
    id,
  );
  await db.insert(merchantBillingCheckouts).values({
    id,
    merchantId,
    amountMinor,
    providerPreferenceId: preference.id,
    checkoutUrl: preference.url,
    createdBy: userId,
    createdAt: now,
  });
  return { url: preference.url, amountMinor };
}

/**
 * Aplica un pago del proveedor a su cobro. Idempotente: un cobro ya aprobado no cambia. Solo un
 * pago aprobado, con la referencia y el monto del cobro, imputa. Devuelve un error si no corresponde.
 */
export async function applyBillingPayment(db: Db, provider: ProviderPayment, now = new Date()): Promise<string | null> {
  const ref = provider.externalReference ?? "";
  const checkoutId = ref.startsWith(REFERENCE_PREFIX) ? ref.slice(REFERENCE_PREFIX.length) : "";
  if (!UUID.test(checkoutId)) return "El pago no es un cobro a un comercio";
  if (provider.status !== "approved") return null;
  return db.transaction(async (tx) => {
    const [checkout] = await tx.select().from(merchantBillingCheckouts).where(eq(merchantBillingCheckouts.id, checkoutId)).for("update");
    if (!checkout) return "Cobro desconocido";
    if (checkout.status === BillingCheckoutStatus.APPROVED) return null;
    if (Math.round(provider.transactionAmount * 100) !== checkout.amountMinor) return "El monto del pago no coincide con el cobro";

    await tx.select({ id: merchants.id }).from(merchants).where(eq(merchants.id, checkout.merchantId)).for("update");
    const reference = `Mercado Pago ${provider.id}`;
    let remaining = checkout.amountMinor;
    const applied: Array<{ month: string | null; settlementId: string | null; amountMinor: number }> = [];
    for (const item of await debtItems(tx, checkout.merchantId, now)) {
      if (remaining <= 0) break;
      const amountMinor = Math.min(remaining, item.outstandingMinor);
      if (item.kind === "SUBSCRIPTION") {
        await tx.insert(subscriptionPayments).values({
          id: randomUUID(),
          merchantId: checkout.merchantId,
          month: item.month,
          amountMinor,
          reference,
          createdBy: checkout.createdBy,
          createdAt: now,
        });
      } else {
        await tx.insert(settlementPayments).values({
          settlementId: item.settlementId,
          amountMinor,
          method: "MERCADO_PAGO",
          reference,
          paidAt: now,
          createdBy: checkout.createdBy,
        });
      }
      applied.push({ month: item.month, settlementId: item.settlementId, amountMinor });
      remaining -= amountMinor;
    }
    await tx
      .update(merchantBillingCheckouts)
      .set({ status: BillingCheckoutStatus.APPROVED, providerPaymentId: provider.id, unallocatedMinor: remaining, resolvedAt: now })
      .where(eq(merchantBillingCheckouts.id, checkout.id));
    await recordAudit(tx, { userId: checkout.createdBy, requestId: "mp-billing" }, {
      action: "billing.checkout.approved",
      entityType: "merchant",
      entityId: checkout.merchantId,
      after: { checkoutId: checkout.id, paymentId: provider.id, amountMinor: checkout.amountMinor, applied, unallocatedMinor: remaining },
    });
    await reconcilePause(tx, checkout.merchantId, now);
    return null;
  });
}

/** Consulta a Mercado Pago los cobros sin confirmar (en local y en pruebas no llegan webhooks). */
async function syncPendingCheckouts(db: Db, ctx: PaymentsContext | null, merchantId: string, now: Date): Promise<void> {
  const token = ctx?.platformAccessToken;
  if (!ctx || !token) return;
  const pending = await db
    .select({ id: merchantBillingCheckouts.id })
    .from(merchantBillingCheckouts)
    .where(
      and(
        eq(merchantBillingCheckouts.merchantId, merchantId),
        eq(merchantBillingCheckouts.status, BillingCheckoutStatus.PENDING),
        gt(merchantBillingCheckouts.createdAt, new Date(now.getTime() - CHECKOUT_SYNC_MS)),
      ),
    );
  for (const { id } of pending) {
    try {
      const found = await ctx.gateway.searchPayments(token, `${REFERENCE_PREFIX}${id}`);
      const approved = found.find((p) => p.status === "approved");
      if (approved) await applyBillingPayment(db, approved, now);
    } catch {
      // Sin respuesta de Mercado Pago: lo confirma el webhook o la próxima consulta.
    }
  }
}

/** Webhook de un pago de la cuenta de Voyya. Devuelve el error a registrar, o null. */
export async function handlePlatformPayment(db: Db, ctx: PaymentsContext, paymentId: string): Promise<string | null> {
  if (!ctx.platformAccessToken) return "Pago desconocido";
  const provider = await ctx.gateway.getPayment(ctx.platformAccessToken, paymentId);
  return applyBillingPayment(db, provider);
}

// ---------------------------------------------------------------------------
// Pausa por mora
// ---------------------------------------------------------------------------

/**
 * Pone o saca la pausa según la mora de hoy. Se llama con el comercio bloqueado. Pausa solo a un
 * comercio aprobado y no eximido; la saca siempre que ya no corresponda.
 */
async function reconcilePause(tx: DbOrTx, merchantId: string, now: Date): Promise<"PAUSED" | "RESUMED" | null> {
  const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId));
  if (!merchant) return null;
  const items = await debtItems(tx, merchantId, now);
  const due = latenessOf(items, now).stage === BillingStage.PAUSED;
  const shouldPause = due && !merchant.billingPauseExempt && merchant.status === "APPROVED";
  if (shouldPause === (merchant.billingPausedAt !== null)) return null;
  await tx.update(merchants).set({ billingPausedAt: shouldPause ? now : null }).where(eq(merchants.id, merchantId));
  await tx.insert(auditLogs).values({
    actorUserId: null,
    requestId: "billing-lateness",
    action: shouldPause ? "merchant.billing_pause" : "merchant.billing_resume",
    entityType: "merchant",
    entityId: merchantId,
    after: { at: now.toISOString() },
  });
  if (shouldPause) {
    const totalMinor = totalOf(items);
    await tx.insert(notificationOutbox).values({
      kind: "BILLING_PAUSED",
      audience: "MERCHANT",
      merchantId,
      payload: {
        title: "Tu comercio no aparece en la app",
        body: `Tenés ${formatARS(totalMinor)} pendientes. Pagalos desde el panel y se reactiva solo.`,
        url: `/m/${merchantId}/billing`,
        tag: `billing-${merchantId}`,
      },
    });
  }
  return shouldPause ? "PAUSED" : "RESUMED";
}

/** Worker: pausa a los que llegaron al día 10 y reactiva a los que ya no deben. Devuelve los cambios. */
export async function enforceBillingPauses(db: Db, now = new Date()): Promise<number> {
  const candidates = await db
    .selectDistinct({ id: merchants.id })
    .from(merchants)
    .where(
      or(
        isNotNull(merchants.billingPausedAt),
        inArray(merchants.id, db.select({ id: subscriptionTerms.merchantId }).from(subscriptionTerms)),
        inArray(merchants.id, db.select({ id: settlements.merchantId }).from(settlements)),
      ),
    );
  let changed = 0;
  for (const { id } of candidates) {
    const change = await db.transaction(async (tx) => {
      await tx.select({ id: merchants.id }).from(merchants).where(eq(merchants.id, id)).for("update");
      return reconcilePause(tx, id, now);
    });
    if (change) changed++;
  }
  return changed;
}

/** El admin exime (o deja de eximir) a un comercio de la pausa por mora. */
export async function setBillingPauseExempt(
  db: Db,
  ctx: PaymentsContext | null,
  merchantId: string,
  exempt: boolean,
  actor: Actor,
  now = new Date(),
): Promise<MerchantDebtDto> {
  await db.transaction(async (tx) => {
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, merchantId)).for("update");
    if (!merchant) throw notFound("Comercio");
    if (merchant.billingPauseExempt !== exempt) {
      await tx.update(merchants).set({ billingPauseExempt: exempt }).where(eq(merchants.id, merchantId));
      await recordAudit(tx, actor, {
        action: "merchant.billing_pause_exempt",
        entityType: "merchant",
        entityId: merchantId,
        before: { exempt: merchant.billingPauseExempt },
        after: { exempt },
      });
    }
    await reconcilePause(tx, merchantId, now);
  });
  return debtDto(db, merchantId, ctx, now);
}
