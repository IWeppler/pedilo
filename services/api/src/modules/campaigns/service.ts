import {
  type CampaignPhase,
  campaignPhase,
  campaignShowsNow,
  currentDaypart,
  DAYPARTS,
  type DaypartKey,
  localWeekdayMinute,
  OrderStatus,
} from "@pedilo/domain";
import { randomBytes } from "node:crypto";

import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, lte, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, notFound } from "../../lib/errors";
import { groupBy } from "../../lib/group-by";
import { media, mediaUrl, processBanner } from "../../lib/media";
import { type Actor, recordAudit } from "../audit/service";
import { categories, CategoryKind } from "../catalog/schema";
import { cities } from "../geography/schema";
import { products } from "../menu/schema";
import { listCityOrderableProducts } from "../menu/service";
import { merchants } from "../merchants/schema";
import { type CityMerchantDto, listApprovedMerchantsInCity } from "../merchants/service";
import { orders } from "../orders/schema";
import { type CampaignRow, campaigns, campaignStats, homeDayparts } from "./schema";

/**
 * Campañas y momentos del día del inicio (ADR 0104). El admin las programa por ciudad; la app pide
 * «el momento» y muestra la campaña activa de mayor prioridad o, si no hay, la colección de la hora.
 */

const COMPLETED = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
const PRODUCTS_LIMIT = 12;
/** Menos que esto y la fila de la hora se ve vacía: mejor no mostrarla. */
const DAYPART_MIN = 3;

export interface CampaignInput {
  cityId: string;
  name: string;
  title: string;
  subtitle?: string | null | undefined;
  startsAt: string;
  endsAt: string;
  dailyFromMinute?: number | null | undefined;
  dailyToMinute?: number | null | undefined;
  weekdays?: number[] | undefined;
  priority?: number | undefined;
  sponsorName?: string | null | undefined;
  productIds?: string[] | undefined;
  merchantIds?: string[] | undefined;
  foodTypeIds?: string[] | undefined;
  paused?: boolean | undefined;
}

export interface CampaignStatsDto {
  impressions: number;
  clicks: number;
  adds: number;
  orders: number;
  newCustomers: number;
  salesMinor: number;
  discountMinor: number;
}

export interface CampaignDto {
  id: string;
  cityId: string;
  name: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  startsAt: string;
  endsAt: string;
  dailyFromMinute: number | null;
  dailyToMinute: number | null;
  weekdays: number[];
  priority: number;
  sponsorName: string | null;
  productIds: string[];
  merchantIds: string[];
  foodTypeIds: string[];
  paused: boolean;
  phase: CampaignPhase;
  stats: CampaignStatsDto;
}

const EMPTY_STATS: CampaignStatsDto = { impressions: 0, clicks: 0, adds: 0, orders: 0, newCustomers: 0, salesMinor: 0, discountMinor: 0 };

function toDto(row: CampaignRow, stats: CampaignStatsDto | undefined, now: Date): CampaignDto {
  return {
    id: row.id,
    cityId: row.cityId,
    name: row.name,
    title: row.title,
    subtitle: row.subtitle,
    imageUrl: mediaUrl(row.imagePath),
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    dailyFromMinute: row.dailyFromMinute,
    dailyToMinute: row.dailyToMinute,
    weekdays: row.weekdays,
    priority: row.priority,
    sponsorName: row.sponsorName,
    productIds: row.productIds,
    merchantIds: row.merchantIds,
    foodTypeIds: row.foodTypeIds,
    paused: row.paused,
    phase: campaignPhase(row, now),
    stats: stats ?? EMPTY_STATS,
  };
}

/** Vistas, toques y agregados (contadores) y pedidos completados que trajo cada campaña. */
async function statsOf(db: DbOrTx, ids: string[]): Promise<Map<string, CampaignStatsDto>> {
  const result = new Map<string, CampaignStatsDto>();
  if (ids.length === 0) return result;
  const counters = await db
    .select({
      id: campaignStats.campaignId,
      impressions: sql<number>`coalesce(sum(${campaignStats.impressions}), 0)`.mapWith(Number),
      clicks: sql<number>`coalesce(sum(${campaignStats.clicks}), 0)`.mapWith(Number),
      adds: sql<number>`coalesce(sum(${campaignStats.adds}), 0)`.mapWith(Number),
    })
    .from(campaignStats)
    .where(inArray(campaignStats.campaignId, ids))
    .groupBy(campaignStats.campaignId);
  for (const c of counters) result.set(c.id, { ...EMPTY_STATS, ...c });

  // Cliente nuevo: no tenía ningún pedido completado antes de este.
  const earlier = sql`exists (select 1 from ${orders} o2 where o2.customer_user_id = ${orders.customerUserId}
    and o2.id <> ${orders.id} and o2.created_at < ${orders.createdAt} and o2.status in ('DELIVERED', 'PICKED_UP'))`;
  const sales = await db
    .select({
      id: orders.sourceId,
      orders: sql<number>`count(*)`.mapWith(Number),
      newCustomers: sql<number>`count(*) filter (where ${orders.customerUserId} is not null and not ${earlier})`.mapWith(Number),
      salesMinor: sql<number>`coalesce(sum(${orders.subtotalMinor}), 0)`.mapWith(Number),
      discountMinor: sql<number>`coalesce(sum(${orders.discountMinor} + ${orders.platformDiscountMinor}), 0)`.mapWith(Number),
    })
    .from(orders)
    .where(and(eq(orders.sourceKind, "CAMPAIGN"), inArray(orders.sourceId, ids), inArray(orders.status, COMPLETED)))
    .groupBy(orders.sourceId);
  for (const s of sales) {
    if (!s.id) continue;
    result.set(s.id, { ...(result.get(s.id) ?? EMPTY_STATS), orders: s.orders, newCustomers: s.newCustomers, salesMinor: s.salesMinor, discountMinor: s.discountMinor });
  }
  return result;
}

async function load(db: DbOrTx, id: string): Promise<CampaignRow> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!row) throw notFound("Campaña");
  return row;
}

export async function listCampaigns(db: Db, opts: { cityId?: string | undefined } = {}, now = new Date()): Promise<CampaignDto[]> {
  const rows = await db
    .select()
    .from(campaigns)
    .where(opts.cityId ? eq(campaigns.cityId, opts.cityId) : undefined)
    .orderBy(desc(campaigns.startsAt))
    .limit(200);
  const stats = await statsOf(db, rows.map((r) => r.id));
  // Primero lo que está en el aire, después lo que viene, al final lo terminado.
  const order: Record<CampaignPhase, number> = { LIVE: 0, PAUSED: 1, SCHEDULED: 2, ENDED: 3 };
  return rows.map((r) => toDto(r, stats.get(r.id), now)).sort((a, b) => order[a.phase] - order[b.phase]);
}

export async function getCampaign(db: Db, id: string, now = new Date()): Promise<CampaignDto> {
  const row = await load(db, id);
  return toDto(row, (await statsOf(db, [id])).get(id), now);
}

/** Los ids que se eligieron tienen que ser de la ciudad: un producto o comercio de otra ciudad no se mostraría nunca. */
async function validate(db: DbOrTx, input: CampaignInput): Promise<void> {
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (!(endsAt > startsAt)) throw badRequest("La campaña tiene que terminar después de empezar", { field: "endsAt" });
  const from = input.dailyFromMinute ?? null;
  const to = input.dailyToMinute ?? null;
  if ((from == null) !== (to == null)) throw badRequest("Indicá el horario completo: desde y hasta", { field: "dailyToMinute" });
  const [city] = await db.select({ id: cities.id }).from(cities).where(eq(cities.id, input.cityId));
  if (!city) throw badRequest("Ciudad inexistente", { field: "cityId" });
  if (input.foodTypeIds?.length) {
    const found = await db.select({ id: categories.id }).from(categories).where(and(inArray(categories.id, input.foodTypeIds), eq(categories.kind, CategoryKind.PRODUCT)));
    if (found.length !== new Set(input.foodTypeIds).size) throw badRequest("Hay tipos de comida que no existen", { field: "foodTypeIds" });
  }
  if (input.merchantIds?.length) {
    const found = await db.select({ id: merchants.id }).from(merchants).where(inArray(merchants.id, input.merchantIds));
    if (found.length !== new Set(input.merchantIds).size) throw badRequest("Hay comercios que no existen", { field: "merchantIds" });
  }
  if (input.productIds?.length) {
    const found = await db.select({ id: products.id }).from(products).where(inArray(products.id, input.productIds));
    if (found.length !== new Set(input.productIds).size) throw badRequest("Hay productos que no existen", { field: "productIds" });
  }
}

function values(input: CampaignInput) {
  return {
    cityId: input.cityId,
    name: input.name.trim(),
    title: input.title.trim(),
    subtitle: input.subtitle?.trim() || null,
    startsAt: new Date(input.startsAt),
    endsAt: new Date(input.endsAt),
    dailyFromMinute: input.dailyFromMinute ?? null,
    dailyToMinute: input.dailyToMinute ?? null,
    weekdays: [...new Set(input.weekdays ?? [])].sort(),
    priority: input.priority ?? 0,
    sponsorName: input.sponsorName?.trim() || null,
    productIds: [...new Set(input.productIds ?? [])],
    merchantIds: [...new Set(input.merchantIds ?? [])],
    foodTypeIds: [...new Set(input.foodTypeIds ?? [])],
    paused: input.paused ?? false,
  };
}

export async function createCampaign(db: Db, input: CampaignInput, actor: Actor): Promise<CampaignDto> {
  await validate(db, input);
  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(campaigns).values(values(input)).returning();
    await recordAudit(tx, actor, { action: "campaign.create", entityType: "campaign", entityId: created!.id });
    return created!;
  });
  return toDto(row, undefined, new Date());
}

export async function updateCampaign(db: Db, id: string, input: CampaignInput, actor: Actor): Promise<CampaignDto> {
  await load(db, id);
  await validate(db, input);
  await db.transaction(async (tx) => {
    await tx.update(campaigns).set({ ...values(input), updatedAt: new Date() }).where(eq(campaigns.id, id));
    await recordAudit(tx, actor, { action: "campaign.update", entityType: "campaign", entityId: id });
  });
  return getCampaign(db, id);
}

export async function setCampaignPaused(db: Db, id: string, paused: boolean, actor: Actor): Promise<CampaignDto> {
  await load(db, id);
  await db.transaction(async (tx) => {
    await tx.update(campaigns).set({ paused, updatedAt: new Date() }).where(eq(campaigns.id, id));
    await recordAudit(tx, actor, { action: paused ? "campaign.pause" : "campaign.resume", entityType: "campaign", entityId: id });
  });
  return getCampaign(db, id);
}

/** Borra la campaña con sus contadores. Los pedidos que trajo conservan el origen (es solo un dato). */
export async function deleteCampaign(db: Db, id: string, actor: Actor): Promise<void> {
  const row = await load(db, id);
  await db.transaction(async (tx) => {
    await tx.delete(campaigns).where(eq(campaigns.id, id));
    await recordAudit(tx, actor, { action: "campaign.delete", entityType: "campaign", entityId: id, before: { name: row.name } });
  });
  if (row.imagePath) await media.remove(row.imagePath).catch(() => undefined);
}

/** Imagen 2:1 de la campaña, la misma medida que los banners. */
export async function setCampaignImage(db: Db, id: string, bytes: Buffer, focus: { x: number; y: number }, actor: Actor): Promise<CampaignDto> {
  const before = await load(db, id);
  const image = await processBanner(bytes, focus);
  const path = `campaigns/${before.cityId}/campaign-${randomBytes(6).toString("hex")}.webp`;
  await media.put(path, image, "image/webp");
  try {
    await db.transaction(async (tx) => {
      await tx.update(campaigns).set({ imagePath: path, updatedAt: new Date() }).where(eq(campaigns.id, id));
      await recordAudit(tx, actor, { action: "campaign.image", entityType: "campaign", entityId: id });
    });
  } catch (err) {
    await media.remove(path).catch(() => undefined);
    throw err;
  }
  if (before.imagePath) await media.remove(before.imagePath).catch(() => undefined);
  return getCampaign(db, id);
}

export async function removeCampaignImage(db: Db, id: string, actor: Actor): Promise<CampaignDto> {
  const before = await load(db, id);
  await db.transaction(async (tx) => {
    await tx.update(campaigns).set({ imagePath: null, updatedAt: new Date() }).where(eq(campaigns.id, id));
    await recordAudit(tx, actor, { action: "campaign.image_remove", entityType: "campaign", entityId: id });
  });
  if (before.imagePath) await media.remove(before.imagePath).catch(() => undefined);
  return getCampaign(db, id);
}

/** Productos de la ciudad para elegir a mano en el admin, por nombre (o por id para mostrar los ya elegidos). */
export async function searchCampaignProducts(db: Db, opts: { cityId: string; q?: string | undefined; ids?: string[] | undefined }) {
  const [city] = await db.select({ slug: cities.slug }).from(cities).where(eq(cities.id, opts.cityId));
  // Una ciudad que no existe no tiene productos.
  if (!city) return [];
  const cityMerchants = (await listApprovedMerchantsInCity(db, city.slug)) ?? [];
  if (cityMerchants.length === 0) return [];
  const byMerchant = new Map(cityMerchants.map((m) => [m.id, m]));
  const q = opts.q?.trim();
  if (!q && !opts.ids?.length) return [];
  const rows = await db
    .select({ id: products.id, name: products.name, merchantId: products.merchantId, imagePath: products.imagePath, priceMinor: products.priceMinor })
    .from(products)
    .where(
      and(
        inArray(products.merchantId, [...byMerchant.keys()]),
        opts.ids?.length ? inArray(products.id, opts.ids) : and(eq(products.active, true), ilike(products.name, `%${q!.replace(/[%_\\]/g, "\\$&")}%`)),
      ),
    )
    .orderBy(asc(products.name))
    .limit(opts.ids?.length ? opts.ids.length : 20);
  return rows.map((r) => ({
    productId: r.id,
    name: r.name,
    imageUrl: mediaUrl(r.imagePath),
    priceMinor: r.priceMinor,
    merchant: { id: r.merchantId, name: byMerchant.get(r.merchantId)!.displayName },
  }));
}

/** Tipos de comida de cada momento del día: lo elegido en el admin, o los de siempre. */
export async function getDayparts(db: DbOrTx): Promise<Array<{ key: DaypartKey; name: string; title: string; fromMinute: number; toMinute: number; foodTypeIds: string[]; custom: boolean }>> {
  const saved = new Map((await db.select().from(homeDayparts)).map((r) => [r.key, r.foodTypeIds]));
  const slugs = [...new Set(DAYPARTS.flatMap((d) => d.defaultFoodTypes))];
  const bySlug = new Map(
    (await db.select({ id: categories.id, slug: categories.slug }).from(categories).where(and(eq(categories.kind, CategoryKind.PRODUCT), inArray(categories.slug, slugs)))).map((c) => [c.slug, c.id]),
  );
  return DAYPARTS.map((d) => {
    const custom = saved.get(d.key);
    return {
      key: d.key,
      name: d.name,
      title: d.title,
      fromMinute: d.fromMinute,
      toMinute: d.toMinute,
      foodTypeIds: custom ?? d.defaultFoodTypes.flatMap((slug) => bySlug.get(slug) ?? []),
      custom: custom !== undefined,
    };
  });
}

export async function saveDaypart(db: Db, key: DaypartKey, foodTypeIds: string[], actor: Actor) {
  const ids = [...new Set(foodTypeIds)];
  if (ids.length) {
    const found = await db.select({ id: categories.id }).from(categories).where(and(inArray(categories.id, ids), eq(categories.kind, CategoryKind.PRODUCT)));
    if (found.length !== ids.length) throw badRequest("Hay tipos de comida que no existen", { field: "foodTypeIds" });
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(homeDayparts)
      .values({ key, foodTypeIds: ids })
      .onConflictDoUpdate({ target: homeDayparts.key, set: { foodTypeIds: ids, updatedAt: new Date() } });
    await recordAudit(tx, actor, { action: "home_daypart.update", entityType: "home_daypart", entityId: key });
  });
  return getDayparts(db);
}

/**
 * Productos con foto de esos comercios, de esos tipos de comida (sin tipos, todos), repartidos: el
 * primero de cada comercio, después el segundo… Así un comercio con mucho menú no llena la fila.
 */
async function productIdsByFoodType(db: DbOrTx, merchantIds: string[], foodTypeIds: string[], limit: number): Promise<string[]> {
  if (merchantIds.length === 0) return [];
  const ranked = db
    .select({
      id: products.id,
      merchantId: products.merchantId,
      position: sql<number>`row_number() over (partition by ${products.merchantId} order by ${products.sortOrder}, ${products.name})`.mapWith(Number).as("position"),
    })
    .from(products)
    .where(
      and(
        inArray(products.merchantId, merchantIds),
        foodTypeIds.length ? inArray(products.categoryId, foodTypeIds) : undefined,
        eq(products.active, true),
        eq(products.available, true),
        isNotNull(products.imagePath),
      ),
    )
    .as("ranked");
  const rows = await db.select().from(ranked).where(lte(ranked.position, limit)).orderBy(asc(ranked.position));
  const byMerchant = groupBy(rows, (r) => r.merchantId);
  const out: string[] = [];
  for (let round = 0; out.length < limit; round++) {
    let added = false;
    for (const id of merchantIds) {
      const p = byMerchant.get(id)?.[round];
      if (!p || out.length >= limit) continue;
      out.push(p.id);
      added = true;
    }
    if (!added) break;
  }
  return out;
}

type MomentMerchant = { slug: string; name: string; logoUrl: string | null; coverUrl: string | null };

export interface MomentDto {
  kind: "CAMPAIGN" | "DAYPART";
  /** La campaña, para contar vistas y atribuir pedidos; en el momento del día, null. */
  campaignId: string | null;
  daypart: DaypartKey | null;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  sponsorName: string | null;
  products: Awaited<ReturnType<typeof listCityOrderableProducts>>;
  merchants: MomentMerchant[];
}

/** Productos en el orden pedido, solo si se pueden pedir ahora (comercio abierto, con stock). */
async function orderable(db: DbOrTx, open: CityMerchantDto[], ids: string[]) {
  const list = await listCityOrderableProducts(db, open, ids);
  const byId = new Map(list.map((p) => [p.productId, p]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/**
 * Lo que va arriba en el inicio de la ciudad: la campaña activa de mayor prioridad que se muestra a
 * esta hora o, si no hay, la colección del momento del día. Solo comercios abiertos: nada de lo que
 * se muestra queda sin poder pedirse. null si no hay nada que mostrar.
 */
export async function cityMoment(db: Db, citySlug: string, now = new Date()): Promise<MomentDto | null | undefined> {
  const [city] = await db.select({ id: cities.id, timezone: cities.timezone }).from(cities).where(and(eq(cities.slug, citySlug), eq(cities.active, true)));
  if (!city) return undefined;
  const all = (await listApprovedMerchantsInCity(db, citySlug)) ?? [];
  const open = all.filter((m) => m.openNow);
  const local = localWeekdayMinute(now, city.timezone);

  const live = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.cityId, city.id), eq(campaigns.paused, false), lte(campaigns.startsAt, now), gt(campaigns.endsAt, now)))
    .orderBy(desc(campaigns.priority), desc(campaigns.startsAt));
  for (const c of live.filter((c) => campaignShowsNow(c, local))) {
    const participants = c.merchantIds.length ? open.filter((m) => c.merchantIds.includes(m.id)) : [];
    // Con comercios elegidos, los tipos de comida se buscan solo en ellos; sin comercios, en los de comida abiertos.
    const pool = c.merchantIds.length ? participants : open.filter((m) => m.food);
    const typed = c.foodTypeIds.length || c.merchantIds.length ? await productIdsByFoodType(db, pool.map((m) => m.id), c.foodTypeIds, PRODUCTS_LIMIT) : [];
    const ids = [...new Set([...c.productIds, ...typed])].slice(0, PRODUCTS_LIMIT);
    const list = await orderable(db, open, ids);
    if (list.length === 0 && participants.length === 0 && !c.imagePath) continue;
    return {
      kind: "CAMPAIGN",
      campaignId: c.id,
      daypart: null,
      title: c.title,
      subtitle: c.subtitle,
      imageUrl: mediaUrl(c.imagePath),
      sponsorName: c.sponsorName,
      products: list,
      merchants: participants.map((m) => ({ slug: m.slug, name: m.displayName, logoUrl: m.logoUrl, coverUrl: m.coverUrl })),
    };
  }

  const part = currentDaypart(local);
  if (!part) return null;
  const config = (await getDayparts(db)).find((d) => d.key === part.key)!;
  if (config.foodTypeIds.length === 0) return null;
  const food = open.filter((m) => m.food);
  const list = await orderable(db, open, await productIdsByFoodType(db, food.map((m) => m.id), config.foodTypeIds, PRODUCTS_LIMIT));
  if (list.length < DAYPART_MIN) return null;
  return { kind: "DAYPART", campaignId: null, daypart: part.key, title: part.title, subtitle: null, imageUrl: null, sponsorName: null, products: list, merchants: [] };
}

export async function trackCampaign(db: Db, id: string, kind: "impression" | "click" | "add", now = new Date()): Promise<void> {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(now);
  const [exists] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, id));
  if (!exists) return;
  const column = kind === "impression" ? "impressions" : kind === "click" ? "clicks" : "adds";
  await db
    .insert(campaignStats)
    .values({ campaignId: id, day, [column]: 1 })
    .onConflictDoUpdate({ target: [campaignStats.campaignId, campaignStats.day], set: { [column]: sql`${campaignStats[column]} + 1` } });
}

/** La campaña existe (para atribuirle un pedido, ADR 0050): el pedido es del comercio que tocó el cliente. */
export async function isCampaign(db: DbOrTx, id: string): Promise<boolean> {
  const [row] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, id));
  return Boolean(row);
}
