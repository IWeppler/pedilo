import { MerchantCategory } from "@pedilo/domain";
import sharp from "sharp";

import type { Db } from "../../db/client";
import { badRequest, serviceUnavailable } from "../../lib/errors";
import { aiUnitsLeft, finishAiUsage, getAiSettings, reserveAiUsage } from "../ai/service";
import { type Actor, recordAudit } from "../audit/service";
import type { MasterCatalog } from "../master-catalog/client";
import { lockMenuForEdit } from "../menu/service";
import { getMerchantAccess, getMerchantCommissionCategory } from "../merchants/service";
import { findMatches } from "./catalog-match";
import { type MenuReader, MenuReaderError, type MenuReading, type MenuRow, toMenuRows } from "./reader";

/** Carga del menú desde fotos de la carta (ADR 0075). Solo lee: publicar pasa por la importación. */

const FEATURE = "menu.photo_import";
export const MAX_MENU_IMAGES = 6;
/** «Leer con más detalle» cuesta unas 20 veces más: gasta 3 lecturas del cupo. */
export const DETAIL_READS = 3;
const MAX_SIDE = 2000;

export interface PhotoImportContext {
  reader: MenuReader | null;
  catalog: MasterCatalog | null;
  timeZone: string;
}

export interface PhotoImportRow extends MenuRow {
  /** Ficha del catálogo maestro que se propone (kioscos y súper), o null. */
  catalog: { barcode: string; name: string; imageUrl: string | null } | null;
}

export async function photoImportStatus(db: Db, ctx: PhotoImportContext, merchantId: string, userId: string) {
  await getMerchantAccess(db, merchantId, userId);
  const { menuReadsPerDay } = await getAiSettings(db);
  return {
    available: ctx.reader !== null && menuReadsPerDay > 0,
    readsPerDay: menuReadsPerDay,
    readsLeft: await aiUnitsLeft(db, merchantId, FEATURE, menuReadsPerDay, ctx.timeZone),
    detailReads: DETAIL_READS,
    maxImages: MAX_MENU_IMAGES,
  };
}

/** Endereza, achica y saca los metadatos (ubicación incluida). Lo que sale es lo único que ve el modelo. */
export async function prepareImage(input: Buffer): Promise<Buffer> {
  try {
    return await sharp(input)
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#fff" })
      .jpeg({ quality: 88 })
      .toBuffer();
  } catch {
    throw badRequest("Una de las fotos no es una imagen válida. Usá JPG, PNG o WebP.", { field: "file" });
  }
}

const FAILURE: Record<MenuReaderError["reason"], string> = {
  UPSTREAM: "El lector de cartas no respondió. Probá de nuevo en un rato, o cargá los productos con una planilla o a mano.",
  REFUSED: "No pudimos leer estas fotos. Probá con otras, o cargá los productos con una planilla o a mano.",
  INCOMPLETE: "La carta es muy larga para leerla de una vez. Subila en partes, con menos fotos.",
  INVALID: "No pudimos leer la carta. Probá de nuevo, o cargá los productos con una planilla o a mano.",
};

export async function readMenuPhotos(
  db: Db,
  ctx: PhotoImportContext & { reader: MenuReader },
  merchantId: string,
  files: Buffer[],
  detail: boolean,
  actor: Actor,
): Promise<{ rows: PhotoImportRow[]; readsLeft: number }> {
  if (files.length === 0) throw badRequest("Subí al menos una foto de la carta", { field: "file" });
  const images: Buffer[] = [];
  for (const file of files) images.push(await prepareImage(file)); // De a una: la API tiene poca memoria.

  const reservation = await db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const { menuReadsPerDay } = await getAiSettings(tx);
    return reserveAiUsage(tx, {
      merchantId,
      feature: FEATURE,
      units: detail ? DETAIL_READS : 1,
      perDay: menuReadsPerDay,
      timeZone: ctx.timeZone,
      actorUserId: actor.userId,
    });
  });

  let reading: MenuReading;
  try {
    reading = await ctx.reader.read(images, detail);
  } catch (err) {
    await finishAiUsage(db, reservation.id, "FAILED", err instanceof MenuReaderError ? err.usage : null);
    if (err instanceof MenuReaderError) throw serviceUnavailable(FAILURE[err.reason], { reason: err.reason });
    throw err;
  }

  const rows = toMenuRows(reading.items);
  await db.transaction(async (tx) => {
    await finishAiUsage(tx, reservation.id, "OK", reading.usage);
    await recordAudit(tx, actor, {
      action: FEATURE,
      entityType: "merchant",
      entityId: merchantId,
      after: { images: images.length, rows: rows.length, review: rows.filter((r) => r.review).length, detail, model: reading.usage.model },
    });
  });

  const names = rows.map((r) => r.name);
  const matches = ctx.catalog && (await usesMasterCatalog(db, merchantId)) ? await findMatches(ctx.catalog, names) : [];
  return {
    rows: rows.map((r, i) => {
      const m = matches[i];
      return { ...r, catalog: m ? { barcode: m.barcode, name: m.name, imageUrl: m.imageUrl } : null };
    }),
    readsLeft: reservation.left,
  };
}

/** El catálogo maestro tiene productos envasados: sirve para súper, almacén y kiosco. */
async function usesMasterCatalog(db: Db, merchantId: string): Promise<boolean> {
  const category = await getMerchantCommissionCategory(db, merchantId);
  return category === MerchantCategory.KIOSK || category === MerchantCategory.SUPERMARKET;
}
