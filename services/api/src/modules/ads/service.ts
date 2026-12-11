import { formatARSWhole } from "@pedilo/domain";
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { BANNER, media, mediaPath, mediaUrl, processBanner } from "../../lib/media";
import { type Actor, recordAudit } from "../audit/service";
import { chargeAdFee } from "../billing/service";
import { findActiveCityBySlug } from "../geography/service";
import { getMerchantAccess, getMerchantNames, listApprovedMerchantsInCity, merchantCityIds } from "../merchants/service";
import { type AdBannerRow, AdBannerStatus, adBannerEvents, adBanners, adBannerStats, adSettings } from "./schema";

/**
 * Banners de los comercios (ADR 0048).
 *
 * 1. El dueño arma el borrador (ciudad, fechas, texto alternativo) y sube la imagen: 2:1, mínimo
 *    720 × 360, hasta 2 MB; se recorta alrededor del punto que elige.
 * 2. Lo envía a revisión con el precio cotizado (días × tarifa).
 * 3. El admin lo aprueba (se cobra en la liquidación) o lo rechaza con un motivo concreto; un
 *    rechazado se corrige y se reenvía.
 * 4. Aprobado, se ve entre sus fechas en la home de la ciudad, con la etiqueta «Publicidad». El
 *    contenido ya no se cambia: el comercio solo puede pausarlo.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_BANNER_DAYS = 90;

export type BannerPhase = "DRAFT" | "IN_REVIEW" | "REJECTED" | "SCHEDULED" | "LIVE" | "PAUSED" | "ENDED";

export interface BannerDto {
  id: string;
  merchantId: string;
  merchantName: string;
  cityId: string;
  title: string;
  imageUrl: string | null;
  status: AdBannerStatus;
  /** Derivado del estado, las fechas y la pausa. */
  phase: BannerPhase;
  rejectionReason: string | null;
  startsAt: string;
  endsAt: string;
  days: number;
  priceMinor: number;
  paused: boolean;
  impressions: number;
  clicks: number;
  events: Array<{ action: string; reason: string | null; createdAt: string }>;
  createdAt: string;
}

export interface PublicBannerDto {
  id: string;
  imageUrl: string;
  title: string;
  merchant: { slug: string; name: string };
}

export interface BannerInput {
  cityId: string;
  title: string;
  startsAt: string;
  endsAt: string;
}

const daysOf = (startsAt: Date, endsAt: Date) => Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / DAY_MS));

function phaseOf(b: AdBannerRow, now: Date): BannerPhase {
  if (b.status !== AdBannerStatus.APPROVED) return b.status;
  if (b.endsAt <= now) return "ENDED";
  if (b.pausedAt) return "PAUSED";
  return b.startsAt > now ? "SCHEDULED" : "LIVE";
}

async function toDtos(db: DbOrTx, rows: AdBannerRow[], now = new Date()): Promise<BannerDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [names, events, stats] = await Promise.all([
    getMerchantNames(db, [...new Set(rows.map((r) => r.merchantId))]),
    db.select().from(adBannerEvents).where(inArray(adBannerEvents.bannerId, ids)).orderBy(asc(adBannerEvents.createdAt)),
    db
      .select({
        bannerId: adBannerStats.bannerId,
        impressions: sql<number>`sum(${adBannerStats.impressions})::int`,
        clicks: sql<number>`sum(${adBannerStats.clicks})::int`,
      })
      .from(adBannerStats)
      .where(inArray(adBannerStats.bannerId, ids))
      .groupBy(adBannerStats.bannerId),
  ]);
  const statsBy = new Map(stats.map((s) => [s.bannerId, s]));
  return rows.map((b) => ({
    id: b.id,
    merchantId: b.merchantId,
    merchantName: names.get(b.merchantId) ?? "",
    cityId: b.cityId,
    title: b.title,
    imageUrl: mediaUrl(b.imagePath),
    status: b.status,
    phase: phaseOf(b, now),
    rejectionReason: b.rejectionReason,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    days: daysOf(b.startsAt, b.endsAt),
    priceMinor: b.priceMinor,
    paused: b.pausedAt !== null,
    impressions: statsBy.get(b.id)?.impressions ?? 0,
    clicks: statsBy.get(b.id)?.clicks ?? 0,
    events: events
      .filter((e) => e.bannerId === b.id)
      .map((e) => ({ action: e.action, reason: e.reason, createdAt: e.createdAt.toISOString() })),
    createdAt: b.createdAt.toISOString(),
  }));
}

async function loadBanner(db: DbOrTx, merchantId: string, bannerId: string, lock = false): Promise<AdBannerRow> {
  const q = db.select().from(adBanners).where(and(eq(adBanners.id, bannerId), eq(adBanners.merchantId, merchantId)));
  const [row] = lock ? await q.for("update") : await q;
  if (!row) throw notFound("Banner");
  return row;
}

const bannerDto = async (db: DbOrTx, row: AdBannerRow) => (await toDtos(db, [row]))[0]!;

// ---------------------------------------------------------------------------
// Comercio
// ---------------------------------------------------------------------------

export async function listMerchantBanners(db: Db, merchantId: string, userId: string): Promise<BannerDto[]> {
  await getMerchantAccess(db, merchantId, userId);
  const rows = await db.select().from(adBanners).where(eq(adBanners.merchantId, merchantId)).orderBy(desc(adBanners.createdAt));
  return toDtos(db, rows);
}

/** Cotización: días × tarifa del día (la tarifa vigente al enviarlo a revisión). */
export const quoteBanner = (cfg: AdSettingsDto, startsAt: Date, endsAt: Date) => daysOf(startsAt, endsAt) * cfg.bannerDailyMinor;

// ---------------------------------------------------------------------------
// Configuración (admin)
// ---------------------------------------------------------------------------

export interface AdSettingsDto {
  bannerDailyMinor: number;
  maxBannersPerCity: number;
  /** «Destacado» en la lista de comercios (ADR 0073). */
  featuredDailyMinor: number;
  maxFeaturedPerCity: number;
  updatedAt: string | null;
}

/** Valores iniciales hasta que el admin los cambie (la migración ya los carga). */
const DEFAULT_SETTINGS = { bannerDailyMinor: 200_000, maxBannersPerCity: 6, featuredDailyMinor: 150_000, maxFeaturedPerCity: 2 } as const;

export async function getAdSettings(db: DbOrTx): Promise<AdSettingsDto> {
  const [row] = await db.select().from(adSettings).where(eq(adSettings.id, 1));
  return row
    ? {
        bannerDailyMinor: row.bannerDailyMinor,
        maxBannersPerCity: row.maxBannersPerCity,
        featuredDailyMinor: row.featuredDailyMinor,
        maxFeaturedPerCity: row.maxFeaturedPerCity,
        updatedAt: row.updatedAt.toISOString(),
      }
    : { ...DEFAULT_SETTINGS, updatedAt: null };
}

/** El admin cambia la tarifa y el cupo. Los banners ya enviados conservan su precio. */
export async function updateAdSettings(
  db: Db,
  input: { bannerDailyMinor: number; maxBannersPerCity: number; featuredDailyMinor?: number | undefined; maxFeaturedPerCity?: number | undefined },
  actor: Actor,
): Promise<AdSettingsDto> {
  return db.transaction(async (tx) => {
    const before = await getAdSettings(tx);
    const values = {
      bannerDailyMinor: input.bannerDailyMinor,
      maxBannersPerCity: input.maxBannersPerCity,
      featuredDailyMinor: input.featuredDailyMinor ?? before.featuredDailyMinor,
      maxFeaturedPerCity: input.maxFeaturedPerCity ?? before.maxFeaturedPerCity,
      updatedBy: actor.userId,
      updatedAt: new Date(),
    };
    await tx.insert(adSettings).values({ id: 1, ...values }).onConflictDoUpdate({ target: adSettings.id, set: values });
    await recordAudit(tx, actor, { action: "ad_settings.update", entityType: "ad_settings", entityId: "global", before, after: input });
    return getAdSettings(tx);
  });
}

async function validInput(db: DbOrTx, merchantId: string, input: BannerInput, now: Date) {
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (endsAt <= startsAt) throw badRequest("La fecha de fin tiene que ser posterior al inicio", { field: "endsAt" });
  if (endsAt <= now) throw badRequest("La fecha de fin ya pasó", { field: "endsAt" });
  if (daysOf(startsAt, endsAt) > MAX_BANNER_DAYS) throw badRequest(`Un banner dura hasta ${MAX_BANNER_DAYS} días`, { field: "endsAt" });
  if (!(await merchantCityIds(db, merchantId)).includes(input.cityId)) {
    throw badRequest("Elegí una ciudad donde tengas sucursal", { field: "cityId" });
  }
  return { cityId: input.cityId, title: input.title.trim(), startsAt, endsAt };
}

export async function createBanner(db: Db, merchantId: string, input: BannerInput, actor: Actor): Promise<BannerDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  const cfg = await getAdSettings(db);
  const now = new Date();
  const values = await validInput(db, merchantId, input, now);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(adBanners)
      .values({ merchantId, ...values, priceMinor: quoteBanner(cfg, values.startsAt, values.endsAt) })
      .returning();
    await tx.insert(adBannerEvents).values({ bannerId: row!.id, action: "CREATED", actorUserId: actor.userId });
    await recordAudit(tx, actor, { action: "ad_banner.create", entityType: "ad_banner", entityId: row!.id, after: values });
    return bannerDto(tx, row!);
  });
}

const assertEditable = (b: AdBannerRow) => {
  if (b.status === AdBannerStatus.APPROVED) {
    throw conflict("Un banner aprobado no se puede cambiar: pausalo y armá otro", { reason: "BANNER_LOCKED" });
  }
  if (b.status === AdBannerStatus.IN_REVIEW) throw conflict("El banner está en revisión: esperá la respuesta", { reason: "BANNER_IN_REVIEW" });
};

export async function updateBanner(db: Db, merchantId: string, bannerId: string, input: BannerInput, actor: Actor): Promise<BannerDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  const cfg = await getAdSettings(db);
  const values = await validInput(db, merchantId, input, new Date());
  return db.transaction(async (tx) => {
    assertEditable(await loadBanner(tx, merchantId, bannerId, true));
    const [row] = await tx
      .update(adBanners)
      .set({ ...values, priceMinor: quoteBanner(cfg, values.startsAt, values.endsAt), updatedAt: new Date() })
      .where(eq(adBanners.id, bannerId))
      .returning();
    await tx.insert(adBannerEvents).values({ bannerId, action: "EDITED", actorUserId: actor.userId });
    return bannerDto(tx, row!);
  });
}

export async function setBannerImage(
  db: Db,
  merchantId: string,
  bannerId: string,
  bytes: Buffer,
  focus: { x: number; y: number },
  actor: Actor,
): Promise<BannerDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  assertEditable(await loadBanner(db, merchantId, bannerId));
  const image = await processBanner(bytes, focus);
  const path = mediaPath(merchantId, "banner");
  await media.put(path, image, "image/webp");
  let previous: string | null = null;
  let row: AdBannerRow;
  try {
    row = await db.transaction(async (tx) => {
      const before = await loadBanner(tx, merchantId, bannerId, true);
      assertEditable(before);
      previous = before.imagePath;
      const [updated] = await tx.update(adBanners).set({ imagePath: path, updatedAt: new Date() }).where(eq(adBanners.id, bannerId)).returning();
      await tx.insert(adBannerEvents).values({ bannerId, action: "EDITED", reason: "Imagen nueva", actorUserId: actor.userId });
      return updated!;
    });
  } catch (err) {
    await media.remove(path).catch(() => undefined);
    throw err;
  }
  if (previous) await media.remove(previous).catch(() => undefined);
  return bannerDto(db, row);
}

/** Enviar a revisión (borrador o rechazado). Se cotiza con la tarifa de hoy. */
export async function submitBanner(db: Db, merchantId: string, bannerId: string, actor: Actor): Promise<BannerDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  const cfg = await getAdSettings(db);
  return db.transaction(async (tx) => {
    const b = await loadBanner(tx, merchantId, bannerId, true);
    assertEditable(b);
    if (!b.imagePath) throw badRequest("Subí la imagen del banner antes de enviarlo", { field: "file" });
    if (b.endsAt <= new Date()) throw badRequest("La fecha de fin ya pasó: cambiala antes de enviarlo", { field: "endsAt" });
    const [row] = await tx
      .update(adBanners)
      .set({ status: AdBannerStatus.IN_REVIEW, priceMinor: quoteBanner(cfg, b.startsAt, b.endsAt), updatedAt: new Date() })
      .where(eq(adBanners.id, bannerId))
      .returning();
    await tx.insert(adBannerEvents).values({ bannerId, action: "SUBMITTED", actorUserId: actor.userId });
    return bannerDto(tx, row!);
  });
}

/** Pausar o reanudar un banner aprobado (no vuelve a revisión; el cobro no se devuelve). */
export async function setBannerPaused(db: Db, merchantId: string, bannerId: string, paused: boolean, actor: Actor): Promise<BannerDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  return db.transaction(async (tx) => {
    const b = await loadBanner(tx, merchantId, bannerId, true);
    if (b.status !== AdBannerStatus.APPROVED) throw conflict("Solo se pausa un banner aprobado", { reason: "NOT_APPROVED" });
    if ((b.pausedAt !== null) === paused) return bannerDto(tx, b);
    const [row] = await tx
      .update(adBanners)
      .set({ pausedAt: paused ? new Date() : null, updatedAt: new Date() })
      .where(eq(adBanners.id, bannerId))
      .returning();
    await tx.insert(adBannerEvents).values({ bannerId, action: paused ? "PAUSED" : "RESUMED", actorUserId: actor.userId });
    return bannerDto(tx, row!);
  });
}

// ---------------------------------------------------------------------------
// Moderación (admin)
// ---------------------------------------------------------------------------

export async function listBannersForAdmin(db: Db, status: AdBannerStatus | undefined): Promise<BannerDto[]> {
  const rows = await db
    .select()
    .from(adBanners)
    .where(status ? eq(adBanners.status, status) : ne(adBanners.status, AdBannerStatus.DRAFT))
    .orderBy(asc(adBanners.updatedAt))
    .limit(200);
  return toDtos(db, rows);
}

async function loadForReview(db: DbOrTx, bannerId: string): Promise<AdBannerRow> {
  const [b] = await db.select().from(adBanners).where(eq(adBanners.id, bannerId)).for("update");
  if (!b) throw notFound("Banner");
  if (b.status !== AdBannerStatus.IN_REVIEW) throw conflict("El banner no está en revisión", { reason: "NOT_IN_REVIEW" });
  return b;
}

/**
 * Aprobar: controla el cupo de la ciudad (banners aprobados que se superponen en fechas) y carga
 * el cobro en la cuenta del comercio, que entra en la liquidación semanal.
 */
export async function approveBanner(db: Db, bannerId: string, actor: Actor): Promise<BannerDto> {
  return db.transaction(async (tx) => {
    const cfg = await getAdSettings(tx);
    const b = await loadForReview(tx, bannerId);
    if (b.endsAt <= new Date()) throw conflict("La fecha de fin ya pasó: rechazalo para que la cambie", { reason: "EXPIRED" });
    // Cupo por ciudad: lo serializa el bloqueo de la ciudad.
    await tx.execute(sql`SELECT id FROM cities WHERE id = ${b.cityId} FOR UPDATE`);
    const overlapping = await tx
      .select({ id: adBanners.id })
      .from(adBanners)
      .where(
        and(
          eq(adBanners.cityId, b.cityId),
          eq(adBanners.status, AdBannerStatus.APPROVED),
          lte(adBanners.startsAt, b.endsAt),
          gt(adBanners.endsAt, b.startsAt),
        ),
      );
    if (overlapping.length >= cfg.maxBannersPerCity) {
      throw conflict(`La ciudad ya tiene ${cfg.maxBannersPerCity} banners en esas fechas`, { reason: "NO_SLOTS" });
    }
    const [row] = await tx
      .update(adBanners)
      .set({ status: AdBannerStatus.APPROVED, rejectionReason: null, approvedAt: new Date(), updatedAt: new Date() })
      .where(eq(adBanners.id, bannerId))
      .returning();
    await tx.insert(adBannerEvents).values({ bannerId, action: "APPROVED", actorUserId: actor.userId });
    await chargeAdFee(tx, b.merchantId, b.priceMinor, `Banner «${b.title}» (${daysOf(b.startsAt, b.endsAt)} días, ${formatARSWhole(b.priceMinor)})`, actor.userId);
    await recordAudit(tx, actor, { action: "ad_banner.approve", entityType: "ad_banner", entityId: bannerId, after: { priceMinor: b.priceMinor } });
    return bannerDto(tx, row!);
  });
}

/** Rechazar (o pedir cambios) con un motivo concreto; el comercio lo corrige y lo reenvía. */
export async function rejectBanner(db: Db, bannerId: string, reason: string, actor: Actor): Promise<BannerDto> {
  return db.transaction(async (tx) => {
    await loadForReview(tx, bannerId);
    const [row] = await tx
      .update(adBanners)
      .set({ status: AdBannerStatus.REJECTED, rejectionReason: reason.trim(), updatedAt: new Date() })
      .where(eq(adBanners.id, bannerId))
      .returning();
    await tx.insert(adBannerEvents).values({ bannerId, action: "REJECTED", reason: reason.trim(), actorUserId: actor.userId });
    await recordAudit(tx, actor, { action: "ad_banner.reject", entityType: "ad_banner", entityId: bannerId, after: { reason } });
    return bannerDto(tx, row!);
  });
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

/** Banners vigentes de la ciudad: aprobados, sin pausa, dentro de fechas y de comercios aprobados. */
export async function listCityBanners(db: Db, citySlug: string, now = new Date()): Promise<PublicBannerDto[] | null> {
  const city = await findActiveCityBySlug(db, citySlug);
  if (!city) return null;
  const rows = await db
    .select()
    .from(adBanners)
    .where(
      and(
        eq(adBanners.cityId, city.id),
        eq(adBanners.status, AdBannerStatus.APPROVED),
        isNull(adBanners.pausedAt),
        lte(adBanners.startsAt, now),
        gt(adBanners.endsAt, now),
      ),
    )
    .orderBy(asc(adBanners.approvedAt));
  if (rows.length === 0) return [];
  // Solo de comercios aprobados (uno suspendido deja de mostrarse).
  const merchants = await listApprovedMerchantsInCity(db, citySlug, { merchantIds: [...new Set(rows.map((r) => r.merchantId))], now });
  const bySlug = new Map((merchants ?? []).map((m) => [m.id, m]));
  return rows.flatMap((b) => {
    const m = bySlug.get(b.merchantId);
    // Un comercio cerrado no se publicita (ADR 0073).
    return m && m.openNow && b.imagePath ? [{ id: b.id, imageUrl: mediaUrl(b.imagePath)!, title: b.title, merchant: { slug: m.slug, name: m.displayName } }] : [];
  });
}

/** Impresión o clic: contador del día (hora de Argentina). Ignora banners que no existen. */
export async function trackBanner(db: Db, bannerId: string, kind: "impression" | "click", now = new Date()): Promise<void> {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(now);
  const [exists] = await db.select({ id: adBanners.id }).from(adBanners).where(eq(adBanners.id, bannerId));
  if (!exists) return;
  const inc = kind === "impression" ? { impressions: 1, clicks: 0 } : { impressions: 0, clicks: 1 };
  await db
    .insert(adBannerStats)
    .values({ bannerId, day, ...inc })
    .onConflictDoUpdate({
      target: [adBannerStats.bannerId, adBannerStats.day],
      set:
        kind === "impression"
          ? { impressions: sql`${adBannerStats.impressions} + 1` }
          : { clicks: sql`${adBannerStats.clicks} + 1` },
    });
}

export { BANNER };

/** El banner existe y es de ese comercio (para atribuirle un pedido, ADR 0050). */
export async function isMerchantBanner(db: DbOrTx, bannerId: string, merchantId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: adBanners.id })
    .from(adBanners)
    .where(and(eq(adBanners.id, bannerId), eq(adBanners.merchantId, merchantId)));
  return Boolean(row);
}
