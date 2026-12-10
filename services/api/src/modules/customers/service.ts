import { MerchantStatus } from "@pedilo/domain";
import { and, asc, eq, isNull } from "drizzle-orm";

import type { Db } from "../../db/client";
import { notFound } from "../../lib/errors";
import { merchants } from "../merchants/schema";
import { customerFavorites } from "./schema";

export async function listCustomerFavorites(db: Db, userId: string): Promise<{ merchantIds: string[] }> {
  const rows = await db
    .select({ merchantId: customerFavorites.merchantId })
    .from(customerFavorites)
    .where(eq(customerFavorites.userId, userId))
    .orderBy(asc(customerFavorites.createdAt));
  return { merchantIds: rows.map((row) => row.merchantId) };
}

export async function addCustomerFavorite(db: Db, userId: string, merchantId: string): Promise<void> {
  const [merchant] = await db
    .select({ id: merchants.id })
    .from(merchants)
    .where(and(eq(merchants.id, merchantId), eq(merchants.status, MerchantStatus.APPROVED), isNull(merchants.billingPausedAt)));
  if (!merchant) throw notFound("Comercio");

  await db.insert(customerFavorites).values({ userId, merchantId }).onConflictDoNothing();
}

export async function removeCustomerFavorite(db: Db, userId: string, merchantId: string): Promise<void> {
  await db
    .delete(customerFavorites)
    .where(and(eq(customerFavorites.userId, userId), eq(customerFavorites.merchantId, merchantId)));
}
