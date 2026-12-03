import { and, asc, eq, gt, inArray } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, conflict, isUniqueViolation, notFound } from "../../lib/errors";
import { slugify } from "../../lib/slug";
import { type Actor, recordAudit } from "../audit/service";
import { cities, type CityRow, deliverySurcharges, type SurchargeReason } from "./schema";

export interface CityDto {
  id: string;
  name: string;
  slug: string;
  province: string;
  country: string;
  timezone: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCityInput {
  name: string;
  province: string;
  slug?: string | undefined;
  timezone?: string | undefined;
  active?: boolean | undefined;
}

export type UpdateCityInput = Partial<CreateCityInput>;

export function toCityDto(row: CityRow): CityDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    province: row.province,
    country: row.country,
    timezone: row.timezone,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listActiveCities(db: Db): Promise<CityDto[]> {
  const rows = await db.select().from(cities).where(eq(cities.active, true)).orderBy(asc(cities.name));
  return rows.map(toCityDto);
}

export async function listAllCities(db: Db): Promise<CityDto[]> {
  const rows = await db.select().from(cities).orderBy(asc(cities.name));
  return rows.map(toCityDto);
}

export async function getCity(db: DbOrTx, id: string): Promise<CityDto> {
  const [row] = await db.select().from(cities).where(eq(cities.id, id));
  if (!row) throw notFound("Ciudad");
  return toCityDto(row);
}

/** Ciudad activa por slug, o null. Para rutas públicas. */
export async function findActiveCityBySlug(db: DbOrTx, slug: string): Promise<CityDto | null> {
  const [row] = await db
    .select()
    .from(cities)
    .where(and(eq(cities.slug, slug), eq(cities.active, true)));
  return row ? toCityDto(row) : null;
}

export async function createCity(db: Db, input: CreateCityInput, actor: Actor): Promise<CityDto> {
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(cities)
        .values({
          name: input.name,
          province: input.province,
          slug: input.slug ?? slugify(input.name),
          ...(input.timezone !== undefined && { timezone: input.timezone }),
          ...(input.active !== undefined && { active: input.active }),
        })
        .returning();
      if (!row) throw new Error("insert sin resultado");
      const dto = toCityDto(row);
      await recordAudit(tx, actor, { action: "city.create", entityType: "city", entityId: row.id, after: dto });
      return dto;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Ya existe una ciudad con ese slug");
    throw err;
  }
}

export async function updateCity(db: Db, id: string, input: UpdateCityInput, actor: Actor): Promise<CityDto> {
  try {
    return await db.transaction(async (tx) => {
      const [current] = await tx.select().from(cities).where(eq(cities.id, id)).for("update");
      if (!current) throw notFound("Ciudad");

      const [row] = await tx
        .update(cities)
        .set({
          ...(input.name !== undefined && { name: input.name }),
          ...(input.province !== undefined && { province: input.province }),
          ...(input.slug !== undefined && { slug: input.slug }),
          ...(input.timezone !== undefined && { timezone: input.timezone }),
          ...(input.active !== undefined && { active: input.active }),
        })
        .where(eq(cities.id, id))
        .returning();
      if (!row) throw notFound("Ciudad");

      const dto = toCityDto(row);
      await recordAudit(tx, actor, {
        action: "city.update",
        entityType: "city",
        entityId: id,
        before: toCityDto(current),
        after: dto,
      });
      return dto;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("Ya existe una ciudad con ese slug");
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Recargo del envío por lluvia o demanda (ADR 0053)
// ---------------------------------------------------------------------------

/** El envío con recargo se redondea para arriba a $50: precios que se leen fácil. */
const SURCHARGE_ROUND_MINOR = 5_000;
/** Un recargo es por un rato (lluvia, un pico): como mucho 24 horas seguidas. */
const MAX_SURCHARGE_MS = 24 * 60 * 60 * 1000;

/**
 * El envío con el recargo aplicado. Un envío de $0 sigue en $0: lo regala el comercio y el recargo
 * no lo convierte en un cobro.
 */
export function surchargedFee(feeMinor: number, percent: number): number {
  if (feeMinor <= 0 || percent <= 0) return feeMinor;
  return Math.ceil((feeMinor * (100 + percent)) / 100 / SURCHARGE_ROUND_MINOR) * SURCHARGE_ROUND_MINOR;
}

/** Porcentaje vigente por ciudad (las que no tienen recargo no aparecen). */
export async function activeSurcharges(db: DbOrTx, cityIds: string[], now = new Date()): Promise<Map<string, number>> {
  if (cityIds.length === 0) return new Map();
  const rows = await db
    .select({ cityId: deliverySurcharges.cityId, percent: deliverySurcharges.percent })
    .from(deliverySurcharges)
    .where(and(inArray(deliverySurcharges.cityId, cityIds), gt(deliverySurcharges.endsAt, now)));
  return new Map(rows.map((r) => [r.cityId, r.percent]));
}

export interface DeliverySurchargeDto {
  city: { id: string; name: string; province: string };
  /** null = sin recargo ahora. */
  surcharge: { percent: number; reason: SurchargeReason; endsAt: string } | null;
}

/** Todas las ciudades activas, con su recargo si está vigente. */
export async function listDeliverySurcharges(db: Db, now = new Date()): Promise<DeliverySurchargeDto[]> {
  const rows = await db
    .select({ city: cities, s: deliverySurcharges })
    .from(cities)
    .leftJoin(deliverySurcharges, and(eq(deliverySurcharges.cityId, cities.id), gt(deliverySurcharges.endsAt, now)))
    .where(eq(cities.active, true))
    .orderBy(asc(cities.name));
  return rows.map(({ city, s }) => ({
    city: { id: city.id, name: city.name, province: city.province },
    surcharge: s ? { percent: s.percent, reason: s.reason, endsAt: s.endsAt.toISOString() } : null,
  }));
}

export async function setDeliverySurcharge(
  db: Db,
  cityId: string,
  input: { percent: number; reason: SurchargeReason; endsAt: string },
  actor: Actor,
  now = new Date(),
): Promise<DeliverySurchargeDto[]> {
  await getCity(db, cityId);
  const endsAt = new Date(input.endsAt);
  if (endsAt <= now) throw badRequest("La hora de fin ya pasó", { field: "endsAt" });
  if (endsAt.getTime() - now.getTime() > MAX_SURCHARGE_MS) throw badRequest("Un recargo dura como mucho 24 horas", { field: "endsAt" });
  await db.transaction(async (tx) => {
    const values = { percent: input.percent, reason: input.reason, endsAt, updatedBy: actor.userId, updatedAt: now };
    await tx
      .insert(deliverySurcharges)
      .values({ cityId, ...values })
      .onConflictDoUpdate({ target: deliverySurcharges.cityId, set: values });
    await recordAudit(tx, actor, {
      action: "delivery_surcharge.set",
      entityType: "city",
      entityId: cityId,
      after: { percent: input.percent, reason: input.reason, endsAt: endsAt.toISOString() },
    });
  });
  return listDeliverySurcharges(db, now);
}

/** Apaga el recargo ya (sin esperar a la hora de fin). */
export async function clearDeliverySurcharge(db: Db, cityId: string, actor: Actor, now = new Date()): Promise<DeliverySurchargeDto[]> {
  await db.transaction(async (tx) => {
    const [removed] = await tx.delete(deliverySurcharges).where(eq(deliverySurcharges.cityId, cityId)).returning();
    if (removed) {
      await recordAudit(tx, actor, {
        action: "delivery_surcharge.clear",
        entityType: "city",
        entityId: cityId,
        before: { percent: removed.percent, reason: removed.reason, endsAt: removed.endsAt.toISOString() },
      });
    }
  });
  return listDeliverySurcharges(db, now);
}
