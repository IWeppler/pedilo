import { cityKey, OrderStatus, toArgentineMobile } from "@pedilo/domain";
import { and, count, eq, inArray, isNotNull, max } from "drizzle-orm";

import type { Db } from "../../db/client";
import { customerProfiles, users } from "../identity/schema";
import { listContactsOf } from "../interest/service";
import { orders } from "../orders/schema";

/** Cuánto usa Voyya cada cliente: del que solo se anotó en la web al que pide seguido. */
export const CUSTOMER_SEGMENTS = ["WEB", "NO_ORDERS", "ONE", "FEW", "MANY"] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];

const PAGE_SIZE = 50;
/** «Activo»: hizo un pedido en este plazo que se completó. */
const ACTIVE_MS = 30 * 24 * 60 * 60 * 1000;

const segmentOf = (n: number): CustomerSegment => (n === 0 ? "NO_ORDERS" : n === 1 ? "ONE" : n < 5 ? "FEW" : "MANY");

/**
 * Clientes con cuenta y sus pedidos completados, más los que se anotaron en la web y todavía no se
 * registraron (ADR 0092). Se calcula en memoria: alcanza para el volumen de una ciudad.
 */
export async function listCustomerDirectory(
  db: Db,
  filter: { q?: string | undefined; segment?: CustomerSegment | undefined; active?: boolean | undefined; page: number },
  now = new Date(),
) {
  const [accounts, bought, contacts] = await Promise.all([
    db
      .select({ userId: customerProfiles.userId, name: customerProfiles.displayName, phone: customerProfiles.phone, email: users.email, createdAt: customerProfiles.createdAt })
      .from(customerProfiles)
      .innerJoin(users, eq(users.id, customerProfiles.userId)),
    db
      .select({ userId: orders.customerUserId, n: count(), last: max(orders.createdAt) })
      .from(orders)
      .where(and(isNotNull(orders.customerUserId), inArray(orders.status, [OrderStatus.DELIVERED, OrderStatus.PICKED_UP])))
      .groupBy(orders.customerUserId),
    listContactsOf(db, "CUSTOMER"),
  ]);
  const ordersOf = new Map(bought.map((b) => [b.userId, b]));

  const registered = accounts.map((a) => {
    const own = ordersOf.get(a.userId);
    const n = own?.n ?? 0;
    return {
      userId: a.userId as string | null,
      contact: null as (typeof contacts)[number] | null,
      name: a.name,
      phone: toArgentineMobile(a.phone),
      contactPhone: a.phone,
      email: a.email,
      segment: segmentOf(n),
      orders: n,
      lastOrderAt: own?.last?.toISOString() ?? null,
      active: own?.last ? now.getTime() - own.last.getTime() <= ACTIVE_MS : false,
      since: a.createdAt.toISOString(),
    };
  });
  // Si ya se registró con el mismo celular o email, es una sola fila: la de su cuenta.
  const known = new Set(registered.flatMap((r) => [r.phone, r.email?.toLowerCase()]).filter(Boolean));
  const signedUp = contacts
    .filter((c) => !known.has(c.phone ?? c.email ?? ""))
    .map((contact) => ({
      userId: null,
      contact,
      name: contact.name ?? "",
      phone: contact.phone,
      contactPhone: contact.phone ?? "",
      email: contact.email,
      segment: "WEB" as CustomerSegment,
      orders: 0,
      lastOrderAt: null,
      active: false,
      since: contact.createdAt,
    }));

  const q = filter.q ? cityKey(filter.q) : "";
  const digits = filter.q && /^[\d\s+()-]+$/.test(filter.q) ? filter.q.replace(/\D/g, "") : "";
  const found = [...registered, ...signedUp]
    .filter(
      (r) =>
        (!filter.segment || r.segment === filter.segment) &&
        (filter.active === undefined || (r.orders > 0 && r.active === filter.active)) &&
        (!q || cityKey(r.name).includes(q) || (r.email ?? "").toLowerCase().includes(q) || (digits !== "" && (r.phone ?? r.contactPhone).replace(/\D/g, "").includes(digits))),
    )
    // Primero los que más piden; a igual cantidad, el último en llegar.
    .sort((a, b) => b.orders - a.orders || Number(b.userId !== null) - Number(a.userId !== null) || b.since.localeCompare(a.since));

  // Si la página pedida ya no existe, se muestra la última.
  const page = Math.min(filter.page, Math.max(1, Math.ceil(found.length / PAGE_SIZE)));
  return {
    summary: {
      registered: registered.length,
      signedUp: signedUp.length,
      active: registered.filter((r) => r.active).length,
      repeat: registered.filter((r) => r.orders > 1).length,
      withoutOrders: registered.filter((r) => r.orders === 0).length,
    },
    total: found.length,
    page,
    pageSize: PAGE_SIZE,
    items: found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  };
}
