import { ChatRole, ContactKind, OrderStatus, PaymentStatus } from "@pedilo/domain";
import { and, eq, inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { orderMessages } from "../chat/schema";
import { courierProfiles } from "../deliveries/schema";
import { branches, merchants } from "../merchants/schema";
import { orderEvents, orders } from "../orders/schema";
import { payments } from "../payments/schema";
import { platformPromotionRedemptions, platformPromotions, promotionRedemptions, promotions } from "../promotions/schema";
import { localDayBetween } from "./range";
import { addDays } from "./sales";

/**
 * Señales para revisar a mano (ADR 0076): no acusan a nadie, ordenan dónde mirar. Salen de los
 * pedidos, el chat, las promos y los pagos; no hay tablas propias.
 *
 * - **Datos de contacto en el chat:** mensajes en los que se tapó un teléfono, un mail o un link.
 * - **Clientes frecuentes que dejaron de pedir:** le compraron 3 veces o más a un comercio en los
 *   60 días anteriores al período y en el período no le pidieron nada. Si siguen pidiendo en otros
 *   comercios, puede que hayan arreglado por fuera.
 * - **Promos con varias cuentas:** el mismo teléfono o la misma dirección usaron promos desde más de
 *   una cuenta en el período (p. ej. la bienvenida dos veces).
 * - **Pagos:** contracargos y clientes con 3 o más pagos rechazados en el período.
 */

interface Range {
  from: string;
  to: string;
  cityId?: string | undefined;
  timeZone: string;
}

const COMPLETED: OrderStatus[] = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
/** Días antes del período en los que se mira si alguien era cliente frecuente de un comercio. */
const REGULAR_WINDOW_DAYS = 60;
const REGULAR_MIN_ORDERS = 3;
const REJECTED_MIN_ATTEMPTS = 3;
const LIST_LIMIT = 50;

export type ChatSender = "CUSTOMER" | "MERCHANT" | "COURIER";

export interface TrustReport {
  from: string;
  to: string;
  chat: {
    messages: number;
    hidden: number;
    /** Quiénes escribieron datos de contacto, de más a menos. */
    senders: {
      kind: ChatSender;
      id: string;
      name: string;
      detail: string | null;
      hidden: number;
      messages: number;
      orders: number;
      /** Mensajes por tipo de dato tapado (los anteriores a ADR 0077 no lo tienen). */
      contactKinds: Record<ContactKind, number>;
    }[];
  };
  quietRegulars: {
    customer: { id: string; name: string; phone: string };
    merchant: { id: string; name: string };
    previousOrders: number;
    lastOrderAt: string;
    /** Pidió en otros comercios durante el período. */
    orderedElsewhere: boolean;
    /** Mensajes con datos tapados en los pedidos entre los dos, en toda la historia. */
    hiddenMessages: number;
  }[];
  sharedPromotions: {
    signal: "PHONE" | "ADDRESS";
    value: string;
    accounts: number;
    orders: number;
    discountMinor: number;
    promotions: string[];
  }[];
  payments: {
    chargebacks: { paymentId: string; orderId: string; code: string; merchant: string; customer: string; amountMinor: number; at: string }[];
    repeatedRejections: { customer: { id: string; name: string; phone: string }; attempts: number; orders: number; lastAt: string }[];
  };
}

/** Un cliente: el usuario con cuenta; sin cuenta (pedidos viejos de invitado), su teléfono. */
const customerKey = (userId: string | null, phone: string) => userId ?? `tel:${digits(phone)}`;
const digits = (phone: string) => phone.replace(/\D/g, "").slice(-10);
const normalizeAddress = (line: string) =>
  line
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export async function trustReport(db: DbOrTx, { from, to, cityId, timeZone }: Range): Promise<TrustReport> {
  const between = (column: SQL | AnyColumn, a: string, b: string) =>
    localDayBetween(column, a, b, timeZone);
  const city = cityId ? eq(branches.cityId, cityId) : undefined;

  // ------------------------------------------------------------ chat
  const messages = await db
    .select({
      orderId: orderMessages.orderId,
      sender: orderMessages.sender,
      courierId: orderMessages.courierId,
      hidden: orderMessages.hidden,
      hiddenKinds: orderMessages.hiddenKinds,
      merchantId: orders.merchantId,
      merchantName: merchants.displayName,
      customerUserId: orders.customerUserId,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
    })
    .from(orderMessages)
    .innerJoin(orders, eq(orders.id, orderMessages.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .where(and(between(orderMessages.createdAt, from, to), city));

  const courierIds = [...new Set(messages.flatMap((m) => (m.sender === ChatRole.COURIER && m.courierId ? [m.courierId] : [])))];
  const courierNames = new Map<string, string>();
  if (courierIds.length > 0) {
    for (const c of await db.select({ id: courierProfiles.id, name: courierProfiles.displayName }).from(courierProfiles).where(inArray(courierProfiles.id, courierIds))) {
      courierNames.set(c.id, c.name);
    }
  }

  const senders = new Map<string, TrustReport["chat"]["senders"][number] & { orderIds: Set<string> }>();
  for (const m of messages) {
    const kind = m.sender as ChatSender;
    const id = kind === "MERCHANT" ? m.merchantId : kind === "COURIER" ? (m.courierId ?? "—") : customerKey(m.customerUserId, m.customerPhone);
    const key = `${kind}:${id}`;
    let s = senders.get(key);
    if (!s) {
      s = {
        kind,
        id,
        name: kind === "MERCHANT" ? m.merchantName : kind === "COURIER" ? (courierNames.get(id) ?? "—") : m.customerName,
        detail: kind === "CUSTOMER" ? m.customerPhone : null,
        hidden: 0,
        messages: 0,
        orders: 0,
        contactKinds: { PHONE: 0, EMAIL: 0, LINK: 0, HANDLE: 0 },
        orderIds: new Set(),
      };
      senders.set(key, s);
    }
    s.messages++;
    if (m.hidden) {
      s.hidden++;
      s.orderIds.add(m.orderId);
      for (const k of m.hiddenKinds) s.contactKinds[k]++;
    }
  }
  const chatSenders = [...senders.values()]
    .filter((s) => s.hidden > 0)
    .map(({ orderIds, ...s }) => ({ ...s, orders: orderIds.size }))
    .sort((a, b) => b.hidden - a.hidden || b.orders - a.orders)
    .slice(0, LIST_LIMIT);

  // ------------------------------------------------------------ clientes frecuentes que dejaron de pedir
  const windowFrom = addDays(from, -REGULAR_WINDOW_DAYS);
  const windowTo = addDays(from, -1);
  const completed = await db
    .select({
      id: orders.id,
      merchantId: orders.merchantId,
      merchantName: merchants.displayName,
      customerUserId: orders.customerUserId,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
      createdAt: orders.createdAt,
      inPeriod: sql<boolean>`${between(orders.createdAt, from, to)}`,
    })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .where(and(inArray(orders.status, COMPLETED), between(orders.createdAt, windowFrom, to), city));

  // En el período cuenta cualquier pedido que haya llegado al comercio, termine como termine.
  const placedInPeriod = await db
    .select({ merchantId: orders.merchantId, customerUserId: orders.customerUserId, customerPhone: orders.customerPhone })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .where(
      and(
        sql`exists (select 1 from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${orderEvents.toStatus} = ${OrderStatus.PLACED})`,
        between(orders.createdAt, from, to),
        city,
      ),
    );
  const pairInPeriod = new Set(placedInPeriod.map((o) => `${customerKey(o.customerUserId, o.customerPhone)}|${o.merchantId}`));
  const customerInPeriod = new Map<string, Set<string>>();
  for (const o of placedInPeriod) {
    const k = customerKey(o.customerUserId, o.customerPhone);
    customerInPeriod.set(k, (customerInPeriod.get(k) ?? new Set()).add(o.merchantId));
  }

  const pairs = new Map<string, { rows: typeof completed; customer: string; merchantId: string }>();
  for (const o of completed.filter((r) => !r.inPeriod)) {
    const customer = customerKey(o.customerUserId, o.customerPhone);
    const key = `${customer}|${o.merchantId}`;
    const p = pairs.get(key) ?? { rows: [], customer, merchantId: o.merchantId };
    p.rows.push(o);
    pairs.set(key, p);
  }
  const quiet = [...pairs.entries()].filter(([key, p]) => p.rows.length >= REGULAR_MIN_ORDERS && !pairInPeriod.has(key));

  // Mensajes tapados entre cada par, en toda la historia.
  const hiddenByPair = new Map<string, number>();
  const quietOrderIds = quiet.flatMap(([, p]) => p.rows.map((r) => r.id));
  if (quietOrderIds.length > 0) {
    const pairCustomers = [...new Set(quiet.flatMap(([, p]) => p.rows.flatMap((r) => (r.customerUserId ? [r.customerUserId] : []))))];
    const pairMerchants = [...new Set(quiet.map(([, p]) => p.merchantId))];
    const rows = await db
      .select({ merchantId: orders.merchantId, customerUserId: orders.customerUserId, customerPhone: orders.customerPhone, hidden: sql<number>`count(*)`.mapWith(Number) })
      .from(orderMessages)
      .innerJoin(orders, eq(orders.id, orderMessages.orderId))
      .where(
        and(
          eq(orderMessages.hidden, true),
          inArray(orders.merchantId, pairMerchants),
          pairCustomers.length > 0 ? sql`(${inArray(orders.customerUserId, pairCustomers)} or ${orders.customerUserId} is null)` : undefined,
        ),
      )
      .groupBy(orders.merchantId, orders.customerUserId, orders.customerPhone);
    for (const r of rows) {
      const key = `${customerKey(r.customerUserId, r.customerPhone)}|${r.merchantId}`;
      hiddenByPair.set(key, (hiddenByPair.get(key) ?? 0) + r.hidden);
    }
  }

  const quietRegulars = quiet
    .map(([key, p]) => {
      const last = p.rows.reduce((a, b) => (a.createdAt > b.createdAt ? a : b));
      const elsewhere = [...(customerInPeriod.get(p.customer) ?? [])].some((m) => m !== p.merchantId);
      return {
        customer: { id: p.customer, name: last.customerName, phone: last.customerPhone },
        merchant: { id: p.merchantId, name: last.merchantName },
        previousOrders: p.rows.length,
        lastOrderAt: last.createdAt.toISOString(),
        orderedElsewhere: elsewhere,
        hiddenMessages: hiddenByPair.get(key) ?? 0,
      };
    })
    .sort((a, b) => b.hiddenMessages - a.hiddenMessages || Number(b.orderedElsewhere) - Number(a.orderedElsewhere) || b.previousOrders - a.previousOrders)
    .slice(0, LIST_LIMIT);

  // ------------------------------------------------------------ promos con varias cuentas
  const redemptionColumns = {
    orderId: orders.id,
    customerUserId: orders.customerUserId,
    customerPhone: orders.customerPhone,
    addressLine: orders.deliveryAddressLine,
    cityId: branches.cityId,
  };
  const merchantRedemptions = await db
    .select({ ...redemptionColumns, discountMinor: promotionRedemptions.discountMinor, title: promotions.title })
    .from(promotionRedemptions)
    .innerJoin(promotions, eq(promotions.id, promotionRedemptions.promotionId))
    .innerJoin(orders, eq(orders.id, promotionRedemptions.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .where(and(eq(promotionRedemptions.status, "APPLIED"), between(promotionRedemptions.createdAt, from, to), city));
  const platformRedemptions = await db
    .select({ ...redemptionColumns, discountMinor: platformPromotionRedemptions.discountMinor, title: platformPromotions.title })
    .from(platformPromotionRedemptions)
    .innerJoin(platformPromotions, eq(platformPromotions.id, platformPromotionRedemptions.promotionId))
    .innerJoin(orders, eq(orders.id, platformPromotionRedemptions.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .where(and(eq(platformPromotionRedemptions.status, "APPLIED"), between(platformPromotionRedemptions.createdAt, from, to), city));

  type Group = { accounts: Set<string>; orders: Set<string>; discountMinor: number; promotions: Set<string>; value: string };
  const groups = { PHONE: new Map<string, Group>(), ADDRESS: new Map<string, Group>() };
  const add = (signal: "PHONE" | "ADDRESS", key: string, value: string, r: (typeof merchantRedemptions)[number], account: string) => {
    const g = groups[signal].get(key) ?? { accounts: new Set(), orders: new Set(), discountMinor: 0, promotions: new Set(), value };
    g.accounts.add(account);
    g.orders.add(r.orderId);
    g.discountMinor += r.discountMinor;
    g.promotions.add(r.title);
    groups[signal].set(key, g);
  };
  for (const r of [...merchantRedemptions, ...platformRedemptions]) {
    if (!r.customerUserId) continue; // sin cuenta no hay varias cuentas
    if (digits(r.customerPhone).length >= 6) add("PHONE", digits(r.customerPhone), r.customerPhone, r, r.customerUserId);
    if (r.addressLine) add("ADDRESS", `${r.cityId}|${normalizeAddress(r.addressLine)}`, r.addressLine, r, r.customerUserId);
  }
  const sharedPromotions = (["PHONE", "ADDRESS"] as const)
    .flatMap((signal) =>
      [...groups[signal].values()]
        .filter((g) => g.accounts.size > 1)
        .map((g) => ({ signal, value: g.value, accounts: g.accounts.size, orders: g.orders.size, discountMinor: g.discountMinor, promotions: [...g.promotions].sort() })),
    )
    .sort((a, b) => b.accounts - a.accounts || b.discountMinor - a.discountMinor)
    .slice(0, LIST_LIMIT);

  // ------------------------------------------------------------ pagos
  const paymentRows = await db
    .select({
      id: payments.id,
      status: payments.status,
      amountMinor: payments.amountMinor,
      updatedAt: payments.updatedAt,
      orderId: orders.id,
      code: orders.code,
      merchantName: merchants.displayName,
      customerUserId: orders.customerUserId,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .where(and(inArray(payments.status, [PaymentStatus.CHARGEBACK, PaymentStatus.REJECTED]), between(payments.updatedAt, from, to), city));

  const chargebacks = paymentRows
    .filter((p) => p.status === PaymentStatus.CHARGEBACK)
    .map((p) => ({
      paymentId: p.id,
      orderId: p.orderId,
      code: p.code,
      merchant: p.merchantName,
      customer: p.customerName,
      amountMinor: p.amountMinor,
      at: p.updatedAt.toISOString(),
    }))
    .sort((a, b) => b.at.localeCompare(a.at));

  const rejected = new Map<string, { customer: { id: string; name: string; phone: string }; attempts: number; orders: Set<string>; lastAt: Date }>();
  for (const p of paymentRows.filter((r) => r.status === PaymentStatus.REJECTED)) {
    const id = customerKey(p.customerUserId, p.customerPhone);
    const r = rejected.get(id) ?? { customer: { id, name: p.customerName, phone: p.customerPhone }, attempts: 0, orders: new Set(), lastAt: p.updatedAt };
    r.attempts++;
    r.orders.add(p.orderId);
    if (p.updatedAt > r.lastAt) r.lastAt = p.updatedAt;
    rejected.set(id, r);
  }
  const repeatedRejections = [...rejected.values()]
    .filter((r) => r.attempts >= REJECTED_MIN_ATTEMPTS)
    .map((r) => ({ customer: r.customer, attempts: r.attempts, orders: r.orders.size, lastAt: r.lastAt.toISOString() }))
    .sort((a, b) => b.attempts - a.attempts)
    .slice(0, LIST_LIMIT);

  return {
    from,
    to,
    chat: { messages: messages.length, hidden: messages.filter((m) => m.hidden).length, senders: chatSenders },
    quietRegulars,
    sharedPromotions,
    payments: { chargebacks, repeatedRejections },
  };
}
