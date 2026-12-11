import { and, eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/client";
import { usagePreferences } from "./schema";

export type UsageApp = "courier" | "merchant";

export async function getUsagePreference(db: DbOrTx, userId: string, app: UsageApp): Promise<{ optOut: boolean }> {
  const [row] = await db.select({ optOut: usagePreferences.optOut }).from(usagePreferences)
    .where(and(eq(usagePreferences.userId, userId), eq(usagePreferences.app, app)));
  return row ?? { optOut: false };
}

export async function setUsagePreference(db: DbOrTx, userId: string, app: UsageApp, optOut: boolean) {
  await db.insert(usagePreferences).values({ userId, app, optOut })
    .onConflictDoUpdate({ target: [usagePreferences.userId, usagePreferences.app], set: { optOut } });
  return { optOut };
}
