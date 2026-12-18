import { desc, eq, or, type SQL } from "drizzle-orm";

import type { Db } from "../../db/client";
import { courierProfiles } from "../deliveries/schema";
import { customerProfiles, users } from "../identity/schema";
import { merchants } from "../merchants/schema";
import { nameMatches, phoneMatches, searchAdminOrders } from "./admin-orders";

/**
 * Búsqueda del panel (Ctrl+K, ADR 0102): con un solo texto, pedidos, comercios, repartidores y
 * clientes. Hasta 5 de cada uno; para ver más, cada sección tiene su lista.
 */
const EACH = 5;

const anyOf = (conditions: Array<SQL | null>) => {
  const list = conditions.filter((c): c is SQL => c !== null);
  return list.length ? or(...list) : null;
};

export async function adminSearch(db: Db, raw: string) {
  const q = raw.trim();
  const hasLetters = /\p{L}/u.test(q);
  const empty = { orders: [], merchants: [], couriers: [], customers: [] };
  if (q.length < 2) return empty;

  const merchantWhere = anyOf([
    hasLetters ? nameMatches(merchants.displayName, q) : null,
    hasLetters ? nameMatches(merchants.legalName, q) : null,
    phoneMatches(merchants.contactPhone, q),
  ]);
  const courierWhere = anyOf([hasLetters ? nameMatches(courierProfiles.displayName, q) : null, phoneMatches(courierProfiles.phone, q)]);
  const customerWhere = anyOf([
    hasLetters ? nameMatches(customerProfiles.displayName, q) : null,
    hasLetters && q.includes("@") ? nameMatches(users.email, q) : null,
    phoneMatches(customerProfiles.phone, q),
  ]);

  const [found, merchantRows, courierRows, customerRows] = await Promise.all([
    searchAdminOrders(db, { q, limit: EACH }),
    merchantWhere
      ? db
          .select({ id: merchants.id, name: merchants.displayName, status: merchants.status, phone: merchants.contactPhone })
          .from(merchants)
          .where(merchantWhere)
          .orderBy(merchants.displayName)
          .limit(EACH)
      : [],
    courierWhere
      ? db
          .select({ id: courierProfiles.id, name: courierProfiles.displayName, phone: courierProfiles.phone, status: courierProfiles.status })
          .from(courierProfiles)
          .where(courierWhere)
          .orderBy(courierProfiles.displayName)
          .limit(EACH)
      : [],
    customerWhere
      ? db
          .select({ userId: customerProfiles.userId, name: customerProfiles.displayName, phone: customerProfiles.phone, email: users.email })
          .from(customerProfiles)
          .innerJoin(users, eq(users.id, customerProfiles.userId))
          .where(customerWhere)
          .orderBy(desc(customerProfiles.createdAt))
          .limit(EACH)
      : [],
  ]);
  return { orders: found.orders, merchants: merchantRows, couriers: courierRows, customers: customerRows };
}
