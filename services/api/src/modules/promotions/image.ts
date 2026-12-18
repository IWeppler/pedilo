import { PromotionKind } from "@pedilo/domain";
import { and, asc, desc, eq, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { media, mediaPath, mediaUrl, processBanner } from "../../lib/media";
import { type Actor, recordAudit } from "../audit/service";
import { merchants } from "../merchants/schema";
import { getMerchantAccess } from "../merchants/service";
import { type PromotionRow, PromotionImageStatus, promotions } from "./schema";
import { type PromotionDto, productsOf, toDto } from "./service";

/**
 * Imagen propia de una oferta para la tarjeta del inicio (ADR 0103). El comercio la diseña y la
 * sube; Voyya solo la aprueba o la rechaza con un motivo. Cada imagen nueva vuelve a revisión, y
 * mientras no esté aprobada la tarjeta se ve como siempre. El descuento lo pone la app encima.
 */

async function dto(db: DbOrTx, row: PromotionRow): Promise<PromotionDto> {
  return toDto(row, (await productsOf(db, [row.id])).get(row.id) ?? null, new Date());
}

async function loadOwn(db: DbOrTx, merchantId: string, promotionId: string, lock = false): Promise<PromotionRow> {
  const q = db.select().from(promotions).where(and(eq(promotions.id, promotionId), eq(promotions.merchantId, merchantId)));
  const [row] = lock ? await q.for("update") : await q;
  if (!row) throw notFound("Promoción");
  return row;
}

export async function setPromotionImage(
  db: Db,
  merchantId: string,
  promotionId: string,
  bytes: Buffer,
  focus: { x: number; y: number },
  actor: Actor,
): Promise<PromotionDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  const current = await loadOwn(db, merchantId, promotionId);
  // Los cupones nunca se publican en el inicio: no tienen tarjeta.
  if (current.kind !== PromotionKind.OFFER) throw badRequest("Solo las ofertas aparecen en el inicio: los cupones no llevan imagen", { field: "file" });
  const image = await processBanner(bytes, focus);
  const path = mediaPath(merchantId, "promo");
  await media.put(path, image, "image/webp");
  let previous: string | null = null;
  let row: PromotionRow;
  try {
    row = await db.transaction(async (tx) => {
      const before = await loadOwn(tx, merchantId, promotionId, true);
      previous = before.imagePath;
      const [updated] = await tx
        .update(promotions)
        .set({ imagePath: path, imageStatus: PromotionImageStatus.IN_REVIEW, imageRejectionReason: null, imageSubmittedAt: new Date(), updatedAt: new Date() })
        .where(eq(promotions.id, promotionId))
        .returning();
      await recordAudit(tx, actor, { action: "promotion.image_submit", entityType: "promotion", entityId: promotionId });
      return updated!;
    });
  } catch (err) {
    await media.remove(path).catch(() => undefined);
    throw err;
  }
  if (previous) await media.remove(previous).catch(() => undefined);
  return dto(db, row);
}

export async function removePromotionImage(db: Db, merchantId: string, promotionId: string, actor: Actor): Promise<PromotionDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  let previous: string | null = null;
  const row = await db.transaction(async (tx) => {
    const before = await loadOwn(tx, merchantId, promotionId, true);
    previous = before.imagePath;
    const [updated] = await tx
      .update(promotions)
      .set({ imagePath: null, imageStatus: null, imageRejectionReason: null, imageSubmittedAt: null, updatedAt: new Date() })
      .where(eq(promotions.id, promotionId))
      .returning();
    if (previous) await recordAudit(tx, actor, { action: "promotion.image_remove", entityType: "promotion", entityId: promotionId });
    return updated!;
  });
  if (previous) await media.remove(previous).catch(() => undefined);
  return dto(db, row);
}

// ---------------------------------------------------------------------------
// Admin: moderación
// ---------------------------------------------------------------------------

export interface PromotionImageReviewDto {
  promotionId: string;
  title: string;
  merchant: { id: string; name: string };
  imageUrl: string;
  status: PromotionImageStatus;
  rejectionReason: string | null;
  submittedAt: string;
  /** El descuento, tal como lo va a poner la app encima. */
  label: string;
}

/** Las que esperan revisión primero (las más viejas arriba); después, las ya revisadas recientes. */
export async function listPromotionImages(db: Db, status: PromotionImageStatus | undefined): Promise<PromotionImageReviewDto[]> {
  const rows = await db
    .select({ p: promotions, merchantName: merchants.displayName })
    .from(promotions)
    .innerJoin(merchants, eq(merchants.id, promotions.merchantId))
    .where(status ? eq(promotions.imageStatus, status) : sql`${promotions.imageStatus} IS NOT NULL`)
    .orderBy(status === PromotionImageStatus.IN_REVIEW ? asc(promotions.imageSubmittedAt) : desc(promotions.imageSubmittedAt))
    .limit(100);
  return Promise.all(
    rows.map(async ({ p, merchantName }) => ({
      promotionId: p.id,
      title: p.title,
      merchant: { id: p.merchantId, name: merchantName },
      imageUrl: mediaUrl(p.imagePath)!,
      status: p.imageStatus!,
      rejectionReason: p.imageRejectionReason,
      submittedAt: p.imageSubmittedAt!.toISOString(),
      label: (await dto(db, p)).label,
    })),
  );
}

async function loadForReview(db: DbOrTx, promotionId: string): Promise<PromotionRow> {
  const [row] = await db.select().from(promotions).where(eq(promotions.id, promotionId)).for("update");
  if (!row || !row.imagePath) throw notFound("Imagen de la promoción");
  if (row.imageStatus !== PromotionImageStatus.IN_REVIEW) throw conflict("La imagen no está en revisión", { reason: "NOT_IN_REVIEW" });
  return row;
}

export async function approvePromotionImage(db: Db, promotionId: string, actor: Actor): Promise<PromotionDto> {
  return db.transaction(async (tx) => {
    await loadForReview(tx, promotionId);
    const [row] = await tx
      .update(promotions)
      .set({ imageStatus: PromotionImageStatus.APPROVED, imageRejectionReason: null, updatedAt: new Date() })
      .where(eq(promotions.id, promotionId))
      .returning();
    await recordAudit(tx, actor, { action: "promotion.image_approve", entityType: "promotion", entityId: promotionId });
    return dto(tx, row!);
  });
}

export async function rejectPromotionImage(db: Db, promotionId: string, reason: string, actor: Actor): Promise<PromotionDto> {
  return db.transaction(async (tx) => {
    await loadForReview(tx, promotionId);
    const [row] = await tx
      .update(promotions)
      .set({ imageStatus: PromotionImageStatus.REJECTED, imageRejectionReason: reason.trim(), updatedAt: new Date() })
      .where(eq(promotions.id, promotionId))
      .returning();
    await recordAudit(tx, actor, { action: "promotion.image_reject", entityType: "promotion", entityId: promotionId, after: { reason } });
    return dto(tx, row!);
  });
}
