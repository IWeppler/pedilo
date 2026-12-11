import { formatARSWhole } from "@pedilo/domain";
import { and, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { type Actor, recordAudit } from "../audit/service";
import { chargeAdFee } from "../billing/service";
import { findActiveCityBySlug, getCity } from "../geography/service";
import { getMerchantNames, merchantCityIds } from "../merchants/service";
import { getAdSettings } from "./service";
import { type FeaturedPlacementRow, featuredPlacements } from "./schema";

/**
 * «Destacado» en la lista de comercios (ADR 0073). Lo carga el admin con el comercio, la ciudad,
 * desde cuándo y cuántos días; el precio es días × tarifa del día y se cobra en la liquidación.
 */

const DAY_MS = 86_400_000;

export type FeaturedPhase = "SCHEDULED" | "LIVE" | "ENDED" | "CANCELLED";

export interface FeaturedDto {
  id: string;
  merchantId: string;
  merchantName: string;
  cityId: string;
  startsAt: string;
  endsAt: string;
  days: number;
  priceMinor: number;
  phase: FeaturedPhase;
  cancelledAt: string | null;
}

function phaseOf(row: FeaturedPlacementRow, now: Date): FeaturedPhase {
  if (row.cancelledAt) return "CANCELLED";
  if (row.endsAt <= now) return "ENDED";
  return row.startsAt <= now ? "LIVE" : "SCHEDULED";
}

async function toDtos(db: DbOrTx, rows: FeaturedPlacementRow[], now = new Date()): Promise<FeaturedDto[]> {
  const names = await getMerchantNames(db, [...new Set(rows.map((r) => r.merchantId))]);
  return rows.map((r) => ({
    id: r.id,
    merchantId: r.merchantId,
    merchantName: names.get(r.merchantId) ?? "—",
    cityId: r.cityId,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    days: Math.round((r.endsAt.getTime() - r.startsAt.getTime()) / DAY_MS),
    priceMinor: r.priceMinor,
    phase: phaseOf(r, now),
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
  }));
}

/** Los últimos, los vigentes y programados primero. */
export async function listFeatured(db: Db): Promise<FeaturedDto[]> {
  const rows = await db.select().from(featuredPlacements).orderBy(desc(featuredPlacements.endsAt)).limit(100);
  const order: Record<FeaturedPhase, number> = { LIVE: 0, SCHEDULED: 1, ENDED: 2, CANCELLED: 3 };
  return (await toDtos(db, rows)).sort((a, b) => order[a.phase] - order[b.phase]);
}

export async function createFeatured(
  db: Db,
  input: { merchantId: string; cityId: string; startsAt: string; days: number },
  actor: Actor,
): Promise<FeaturedDto> {
  const startsAt = new Date(input.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw badRequest("Elegí desde cuándo", { field: "startsAt" });
  const endsAt = new Date(startsAt.getTime() + input.days * DAY_MS);
  if (endsAt <= new Date()) throw badRequest("Esas fechas ya pasaron", { field: "startsAt" });

  return db.transaction(async (tx) => {
    const city = await getCity(tx, input.cityId);
    if (!city) throw notFound("Ciudad");
    const names = await getMerchantNames(tx, [input.merchantId]);
    if (!names.has(input.merchantId)) throw notFound("Comercio");
    if (!(await merchantCityIds(tx, input.merchantId)).includes(input.cityId)) {
      throw badRequest("El comercio no tiene sucursal en esa ciudad", { field: "cityId" });
    }

    // Cupo por ciudad: lo serializa el bloqueo de la ciudad.
    await tx.execute(sql`SELECT id FROM cities WHERE id = ${input.cityId} FOR UPDATE`);
    const cfg = await getAdSettings(tx);
    const overlapping = await tx
      .select({ merchantId: featuredPlacements.merchantId })
      .from(featuredPlacements)
      .where(
        and(
          eq(featuredPlacements.cityId, input.cityId),
          isNull(featuredPlacements.cancelledAt),
          lte(featuredPlacements.startsAt, endsAt),
          gt(featuredPlacements.endsAt, startsAt),
        ),
      );
    if (overlapping.some((o) => o.merchantId === input.merchantId)) {
      throw conflict("Ese comercio ya está destacado en esas fechas", { reason: "ALREADY_FEATURED" });
    }
    if (overlapping.length >= cfg.maxFeaturedPerCity) {
      throw conflict(`La ciudad ya tiene ${cfg.maxFeaturedPerCity} destacados en esas fechas`, { reason: "NO_SLOTS" });
    }

    const priceMinor = input.days * cfg.featuredDailyMinor;
    const [row] = await tx
      .insert(featuredPlacements)
      .values({ merchantId: input.merchantId, cityId: input.cityId, startsAt, endsAt, priceMinor, createdBy: actor.userId })
      .returning();
    await chargeAdFee(tx, input.merchantId, priceMinor, `Destacado en ${city.name} (${input.days} días, ${formatARSWhole(priceMinor)})`, actor.userId);
    await recordAudit(tx, actor, { action: "featured.create", entityType: "featured_placement", entityId: row!.id, after: { ...input, priceMinor } });
    return (await toDtos(tx, [row!]))[0]!;
  });
}

/** Lo saca de la lista. No devuelve el cobro (como pausar un banner). */
export async function cancelFeatured(db: Db, id: string, actor: Actor): Promise<FeaturedDto> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(featuredPlacements).where(eq(featuredPlacements.id, id)).for("update");
    if (!row) throw notFound("Destacado");
    if (row.cancelledAt) return (await toDtos(tx, [row]))[0]!;
    const [updated] = await tx.update(featuredPlacements).set({ cancelledAt: new Date() }).where(eq(featuredPlacements.id, id)).returning();
    await recordAudit(tx, actor, { action: "featured.cancel", entityType: "featured_placement", entityId: id });
    return (await toDtos(tx, [updated!]))[0]!;
  });
}

/** Comercios destacados ahora en la ciudad, en el orden en que se cargaron. */
export async function featuredMerchantIdsInCity(db: DbOrTx, citySlug: string, merchantIds: string[], now = new Date()): Promise<string[]> {
  if (merchantIds.length === 0) return [];
  const city = await findActiveCityBySlug(db, citySlug);
  if (!city) return [];
  const rows = await db
    .select({ merchantId: featuredPlacements.merchantId })
    .from(featuredPlacements)
    .where(
      and(
        eq(featuredPlacements.cityId, city.id),
        inArray(featuredPlacements.merchantId, merchantIds),
        isNull(featuredPlacements.cancelledAt),
        lte(featuredPlacements.startsAt, now),
        gt(featuredPlacements.endsAt, now),
      ),
    )
    .orderBy(featuredPlacements.createdAt);
  return [...new Set(rows.map((r) => r.merchantId))];
}
