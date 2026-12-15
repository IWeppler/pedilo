import { and, eq, gte, lt, sql } from "drizzle-orm";

import type { Db, DbOrTx, Tx } from "../../db/client";
import { tooManyRequests } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { getMerchantNames } from "../merchants/service";
import { type AiFeature, aiSettings, aiUsage } from "./schema";

/** Uso de IA: cupo por comercio, registro del gasto y configuración del admin (ADR 0075). */

export interface AiSettingsDto {
  menuReadsPerDay: number;
  updatedAt: string | null;
}

const DEFAULT_SETTINGS = { menuReadsPerDay: 10 } as const;

export async function getAiSettings(db: DbOrTx): Promise<AiSettingsDto> {
  const [row] = await db.select().from(aiSettings).where(eq(aiSettings.id, 1));
  return row ? { menuReadsPerDay: row.menuReadsPerDay, updatedAt: row.updatedAt.toISOString() } : { ...DEFAULT_SETTINGS, updatedAt: null };
}

export async function updateAiSettings(db: Db, input: { menuReadsPerDay: number }, actor: Actor): Promise<AiSettingsDto> {
  return db.transaction(async (tx) => {
    const before = await getAiSettings(tx);
    const values = { ...input, updatedBy: actor.userId, updatedAt: new Date() };
    await tx.insert(aiSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: aiSettings.id, set: values });
    await recordAudit(tx, actor, { action: "ai_settings.update", entityType: "ai_settings", entityId: "global", before, after: input });
    return getAiSettings(tx);
  });
}

/** Cupo que le queda hoy al comercio. El día se corta a la medianoche de `timeZone`. */
export async function aiUnitsLeft(db: DbOrTx, merchantId: string, feature: AiFeature, perDay: number, timeZone: string): Promise<number> {
  const [row] = await db
    .select({ used: sql<number>`coalesce(sum(${aiUsage.units}), 0)::int` })
    .from(aiUsage)
    .where(
      and(
        eq(aiUsage.merchantId, merchantId),
        eq(aiUsage.feature, feature),
        gte(aiUsage.createdAt, sql`date_trunc('day', now() at time zone ${timeZone}) at time zone ${timeZone}`),
      ),
    );
  return Math.max(0, perDay - (row?.used ?? 0));
}

/**
 * Aparta el cupo ANTES de llamar al modelo, para que dos pedidos a la vez no lo pasen. Quien llama
 * tiene que tener bloqueado al comercio en `tx`. Se cierra con `finishAiUsage`.
 */
export async function reserveAiUsage(
  tx: Tx,
  input: { merchantId: string; feature: AiFeature; units: number; perDay: number; timeZone: string; actorUserId: string },
): Promise<{ id: string; left: number }> {
  const left = await aiUnitsLeft(tx, input.merchantId, input.feature, input.perDay, input.timeZone);
  if (left < input.units) {
    throw tooManyRequests(
      left === 0
        ? "Ya usaste todas las lecturas de hoy. Mañana se renuevan."
        : `Hoy ${left === 1 ? "te queda 1 lectura" : `te quedan ${left} lecturas`} y esta usa ${input.units}.`,
      { reason: "AI_DAILY_LIMIT", left },
    );
  }
  const [row] = await tx
    .insert(aiUsage)
    .values({ merchantId: input.merchantId, feature: input.feature, units: input.units, actorUserId: input.actorUserId })
    .returning({ id: aiUsage.id });
  return { id: row!.id, left: left - input.units };
}

export interface AiConsumption {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

/** Cierra una reserva. Si falló sin consumir nada (el servicio no respondió), devuelve el cupo. */
export async function finishAiUsage(db: DbOrTx, id: string, status: "OK" | "FAILED", consumption: AiConsumption | null): Promise<void> {
  await db
    .update(aiUsage)
    .set({ status, ...(consumption ?? { units: 0 }) })
    .where(eq(aiUsage.id, id));
}

export interface AiUsageReport {
  month: string;
  calls: number;
  failed: number;
  costMicros: number;
  byMerchant: Array<{
    merchantId: string;
    merchantName: string;
    calls: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    costMicros: number;
  }>;
}

/** Gasto de un mes (`AAAA-MM`; sin él, el actual), de mayor a menor. */
export async function aiUsageReport(db: DbOrTx, month: string | undefined, timeZone: string): Promise<AiUsageReport> {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const m = month ?? today.slice(0, 7);
  const firstDay = `${m}-01`;
  const start = sql`(${firstDay}::timestamp at time zone ${timeZone})`;
  const end = sql`((${firstDay}::timestamp + interval '1 month') at time zone ${timeZone})`;
  const rows = await db
    .select({
      merchantId: aiUsage.merchantId,
      calls: sql<string>`count(*)`,
      failed: sql<string>`count(*) filter (where ${aiUsage.status} = 'FAILED')`,
      inputTokens: sql<string>`sum(${aiUsage.inputTokens})`,
      outputTokens: sql<string>`sum(${aiUsage.outputTokens})`,
      costMicros: sql<string>`sum(${aiUsage.costMicros})`,
    })
    .from(aiUsage)
    .where(and(gte(aiUsage.createdAt, start), lt(aiUsage.createdAt, end)))
    .groupBy(aiUsage.merchantId)
    .orderBy(sql`sum(${aiUsage.costMicros}) desc`);
  const names = await getMerchantNames(
    db,
    rows.map((r) => r.merchantId),
  );
  const byMerchant = rows.map((r) => ({
    merchantId: r.merchantId,
    merchantName: names.get(r.merchantId) ?? "",
    calls: Number(r.calls),
    failed: Number(r.failed),
    inputTokens: Number(r.inputTokens),
    outputTokens: Number(r.outputTokens),
    costMicros: Number(r.costMicros),
  }));
  const total = (key: "calls" | "failed" | "costMicros") => byMerchant.reduce((sum, r) => sum + r[key], 0);
  return { month: m, calls: total("calls"), failed: total("failed"), costMicros: total("costMicros"), byMerchant };
}
