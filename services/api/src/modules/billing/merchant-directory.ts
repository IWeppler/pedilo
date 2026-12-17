import { BillingStage, MerchantStatus, OrderStatus, toArgentineMobile } from "@pedilo/domain";
import { and, count, eq, gte, inArray } from "drizzle-orm";

import type { Db } from "../../db/client";
import { categories } from "../catalog/schema";
import { listContactsOf } from "../interest/service";
import { merchants } from "../merchants/schema";
import { getListingSettings } from "../merchants/service";
import { orders } from "../orders/schema";
import { merchantDebts } from "./merchant-debt";
import { unsettledTotal } from "./settlements";
import { currentFees } from "./subscriptions";

/** Dónde está parado un comercio, del interesado al que ya vende. LISTED: aparece en la app (ADR 0068, ADR 0071). */
export const MERCHANT_SITUATIONS = ["INTERESTED", "DRAFT", "PENDING_REVIEW", "LISTED", "DEBT_PAUSED", "NO_CARD", "SUSPENDED", "REJECTED"] as const;
export type MerchantSituation = (typeof MERCHANT_SITUATIONS)[number];

const SALES_DAYS = 30;

/**
 * Todos los comercios en una lista, con su cuota y su deuda, más los que dejaron sus datos en la web
 * y todavía no se registraron (ADR 0091). Arriba lo que pide atención: revisiones y deudas.
 */
export async function listMerchantDirectory(db: Db, now = new Date()) {
  const [shops, contacts, { requireCardPayment }] = await Promise.all([
    db.select({ merchant: merchants, category: categories.name }).from(merchants).leftJoin(categories, eq(categories.id, merchants.categoryId)),
    listContactsOf(db, "MERCHANT"),
    getListingSettings(db),
  ]);
  const [debts, fees, sold, unsettledMinor] = await Promise.all([
    merchantDebts(db, shops.map((s) => s.merchant.id), now),
    currentFees(db, now),
    db
      .select({ merchantId: orders.merchantId, n: count() })
      .from(orders)
      .where(and(inArray(orders.status, [OrderStatus.DELIVERED, OrderStatus.PICKED_UP]), gte(orders.createdAt, new Date(now.getTime() - SALES_DAYS * 86_400_000))))
      .groupBy(orders.merchantId),
    unsettledTotal(db),
  ]);
  const ordersOf = new Map(sold.map((s) => [s.merchantId, s.n]));

  const registered = shops.map(({ merchant: m, category }) => {
    const debt = debts.get(m.id)!;
    const missingCard = m.status === MerchantStatus.APPROVED && !m.acceptsMercadoPago && !m.cardPaymentExempt;
    const situation: MerchantSituation =
      m.status !== MerchantStatus.APPROVED ? m.status : m.billingPausedAt ? "DEBT_PAUSED" : missingCard && requireCardPayment ? "NO_CARD" : "LISTED";
    return {
      merchantId: m.id,
      contact: null,
      name: m.displayName,
      category,
      phone: toArgentineMobile(m.contactPhone),
      contactPhone: m.contactPhone,
      situation,
      missingCard,
      orders30d: ordersOf.get(m.id) ?? 0,
      fee: fees.get(m.id) ?? null,
      debtMinor: debt.totalMinor,
      lateDays: debt.stage === BillingStage.CURRENT ? 0 : debt.day,
      since: (m.submittedAt ?? m.createdAt).toISOString(),
    };
  });
  // Si ya se registró con el mismo celular, es una sola fila: la del comercio.
  const phones = new Set(registered.map((r) => r.phone));
  const interested = contacts
    .filter((c) => !phones.has(c.phone))
    .map((contact) => ({
      merchantId: null,
      contact,
      name: "businessName" in contact.answers ? contact.answers.businessName : (contact.name ?? ""),
      category: null,
      phone: contact.phone,
      contactPhone: contact.phone ?? "",
      situation: "INTERESTED" as MerchantSituation,
      missingCard: false,
      orders30d: 0,
      fee: null,
      debtMinor: 0,
      lateDays: 0,
      since: contact.createdAt,
    }));

  type Row = (typeof registered)[number];
  const rank = (r: Row) => (r.situation === "PENDING_REVIEW" ? 0 : r.debtMinor > 0 ? 1 : 2);
  registered.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 0 ? a.since.localeCompare(b.since) : rank(a) === 1 ? b.lateDays - a.lateDays || b.debtMinor - a.debtMinor : 0) ||
      a.name.localeCompare(b.name, "es"),
  );
  return {
    requireCardPayment,
    receivableMinor: registered.reduce((n, r) => n + r.debtMinor, 0),
    unsettledMinor,
    items: [...registered, ...interested],
  };
}
