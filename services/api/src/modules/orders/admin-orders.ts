import { isOrderFinal, OrderStatus } from "@pedilo/domain";
import { and, type AnyColumn, desc, eq, ilike, inArray, lt, notInArray, or, type SQL, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { claims } from "../claims/schema";
import { type DeliveryDto, getDeliveriesForOrders } from "../deliveries/service";
import { cities } from "../geography/schema";
import { branches } from "../merchants/schema";
import { orders } from "./schema";
import { loadOrder, type OrderDto } from "./service";

/**
 * Pedidos para soporte (ADR 0102): buscar uno por código, teléfono o nombre (del cliente o del
 * comercio) y verlo entero. El admin ve el teléfono del cliente: es para llamarlo.
 */

const FINAL = Object.values(OrderStatus).filter((s) => isOrderFinal(s));

export type AdminOrderScope = "active" | "done" | "all";

export interface AdminOrderSummary {
  id: string;
  code: string;
  status: OrderStatus;
  merchant: { id: string; name: string };
  customer: { name: string; phone: string };
  fulfillmentType: OrderDto["fulfillmentType"];
  paymentMethod: OrderDto["paymentMethod"];
  paymentStatus: string;
  totalMinor: number;
  scheduledFor: string | null;
  createdAt: string;
}

const PAGE = 50;

const ACCENTED = "áàäâéèëêíìïîóòöôúùüûñ";
const PLAIN = "aaaaeeeeiiiioooouuuun";

/** El texto sin mayúsculas ni tildes, para comparar «pizzeria» con «Pizzería». */
export const plain = (s: string) => [...s.toLowerCase()].map((c) => PLAIN[ACCENTED.indexOf(c)] ?? c).join("");

/** `column` contiene `q`, sin importar mayúsculas ni tildes. */
export function nameMatches(column: AnyColumn, q: string): SQL {
  const like = `%${plain(q.trim()).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return sql`translate(lower(${column}), ${ACCENTED}, ${PLAIN}) like ${like}`;
}

/** `column` (un teléfono) contiene los últimos 10 dígitos buscados; null si son menos de 6. */
export function phoneMatches(column: AnyColumn, q: string): SQL | null {
  const digits = q.replace(/\D/g, "");
  if (digits.length < 6) return null;
  return sql`right(regexp_replace(${column}, '[^0-9]', '', 'g'), 10) like ${`%${digits.slice(-10)}%`}`;
}

/** Qué condiciones arma el texto buscado: código, teléfono (por dígitos) y nombres. */
export function orderSearchConditions(raw: string): SQL[] {
  const q = raw.trim();
  if (!q) return [];
  const conditions: SQL[] = [];
  const code = q.replace(/^#/, "").toUpperCase();
  if (/^[A-Z0-9-]{3,12}$/.test(code)) conditions.push(ilike(orders.code, `${code}%`));
  // Los últimos 10 dígitos: igual que el índice, así «+54 9 3491…» y «3491…» dan lo mismo.
  const phone = phoneMatches(orders.customerPhone, q);
  if (phone) conditions.push(phone);
  if (/\p{L}/u.test(q)) conditions.push(nameMatches(orders.customerName, q), nameMatches(orders.merchantName, q));
  return conditions;
}

export async function searchAdminOrders(
  db: Db,
  input: { q?: string | undefined; scope?: AdminOrderScope | undefined; merchantId?: string | undefined; before?: string | undefined; limit?: number | undefined },
): Promise<{ orders: AdminOrderSummary[]; nextBefore: string | null }> {
  const limit = Math.min(input.limit ?? PAGE, PAGE);
  const where: SQL[] = [];
  const text = orderSearchConditions(input.q ?? "");
  if (input.q?.trim() && text.length === 0) return { orders: [], nextBefore: null };
  if (text.length) where.push(or(...text)!);
  if (input.scope === "active") where.push(notInArray(orders.status, FINAL));
  if (input.scope === "done") where.push(inArray(orders.status, FINAL));
  if (input.merchantId) where.push(eq(orders.merchantId, input.merchantId));
  if (input.before) where.push(lt(orders.createdAt, new Date(input.before)));

  const rows = await db
    .select()
    .from(orders)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(orders.createdAt))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    orders: page.map((o) => ({
      id: o.id,
      code: o.code,
      status: o.status,
      merchant: { id: o.merchantId, name: o.merchantName },
      customer: { name: o.customerName, phone: o.customerPhone },
      fulfillmentType: o.fulfillmentType,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      totalMinor: o.totalMinor,
      scheduledFor: o.scheduledFor?.toISOString() ?? null,
      createdAt: o.createdAt.toISOString(),
    })),
    nextBefore: rows.length > limit ? page.at(-1)!.createdAt.toISOString() : null,
  };
}

export interface AdminOrderDetail extends OrderDto {
  city: { id: string; name: string } | null;
  /** Reparto con repartidor de Voyya, sin el PIN (es del cliente y el comercio). */
  dispatch: (Omit<DeliveryDto, "pin"> & { pin: null }) | null;
  claims: Array<{ id: string; reason: string; status: string; createdAt: string }>;
}

export async function getAdminOrder(db: Db, orderId: string): Promise<AdminOrderDetail> {
  const order = await loadOrder(db, orderId); // 404 si no existe
  const [deliveries, orderClaims, [city]] = await Promise.all([
    getDeliveriesForOrders(db, [orderId]),
    db
      .select({ id: claims.id, reason: claims.reason, status: claims.status, createdAt: claims.createdAt })
      .from(claims)
      .where(eq(claims.orderId, orderId))
      .orderBy(desc(claims.createdAt)),
    db
      .select({ id: cities.id, name: cities.name })
      .from(branches)
      .innerJoin(cities, eq(cities.id, branches.cityId))
      .where(eq(branches.id, order.branch.id)),
  ]);
  const dispatch = deliveries.get(orderId) ?? null;
  return {
    ...order,
    city: city ?? null,
    dispatch: dispatch && { ...dispatch, pin: null },
    claims: orderClaims.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
  };
}
