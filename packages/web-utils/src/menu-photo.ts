import { minorToPesosInput, parsePesosToMinor } from "./forms";
import type { ImportRow } from "./spreadsheet";

/**
 * Revisión de una carta leída desde fotos (ADR 0075): las filas que devuelve
 * `POST /merchants/{id}/menu/photo-import`, editables, hasta convertirlas al cuerpo de la importación.
 */

export interface PhotoRowRead {
  name: string;
  priceMinor: number | null;
  section: string | null;
  description: string | null;
  review: string | null;
  catalog: { barcode: string; name: string; imageUrl: string | null } | null;
}

export interface PhotoRow {
  key: number;
  /** Se importa. Lo marcado para revisar arranca afuera: nada dudoso se publica solo. */
  include: boolean;
  name: string;
  /** Como se escribe en el campo («9500»). */
  price: string;
  section: string;
  description: string;
  review: string | null;
  catalog: PhotoRowRead["catalog"];
  withCatalog: boolean;
  /** Nombre como estaba en la carta, para volver si no quiere la ficha. */
  readName: string;
  edited: boolean;
}

export const toPhotoRows = (rows: PhotoRowRead[]): PhotoRow[] =>
  rows.map((r, key) => ({
    key,
    include: r.review === null,
    name: r.catalog?.name ?? r.name,
    price: r.priceMinor === null ? "" : minorToPesosInput(r.priceMinor),
    section: r.section ?? "",
    description: r.description ?? "",
    review: r.review,
    catalog: r.catalog,
    withCatalog: r.catalog !== null,
    readName: r.name,
    edited: false,
  }));

/** Corregir una fila la da por revisada: pasa a importarse. */
export const editPhotoRow = (row: PhotoRow, patch: Partial<Pick<PhotoRow, "name" | "price" | "section" | "description">>): PhotoRow => ({
  ...row,
  ...patch,
  include: true,
  edited: true,
});

export const applyCatalogItem = (row: PhotoRow, on: boolean): PhotoRow => ({
  ...row,
  withCatalog: on && row.catalog !== null,
  name: on && row.catalog ? row.catalog.name : row.readName,
});

export const countEdited = (rows: PhotoRow[]): number => rows.filter((r) => r.edited).length;

/** Filas a importar y, en el mismo orden, la `key` de cada una (la API responde por posición). */
export function photoImportRows(rows: PhotoRow[]): { rows: ImportRow[]; keys: number[] } {
  const included = rows.filter((r) => r.include);
  return {
    keys: included.map((r) => r.key),
    rows: included.map((r) => {
      const minor = parsePesosToMinor(r.price);
      return {
        name: r.name,
        priceMinor: minor === undefined || Number.isNaN(minor) ? null : minor,
        barcode: r.withCatalog && r.catalog ? r.catalog.barcode : null,
        section: r.section.trim() || null,
        description: r.description.trim() || null,
      };
    }),
  };
}

/** Productos recién creados a los que hay que ponerles la foto de su ficha. Los que ya existían conservan la suya. */
export function catalogPhotos(
  rows: PhotoRow[],
  keys: number[],
  results: Array<{ index: number; action: string; productId: string | null }>,
): Array<{ productId: string; barcode: string }> {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return results.flatMap((r) => {
    const row = byKey.get(keys[r.index]!);
    if (r.action !== "create" || !r.productId || !row?.withCatalog || !row.catalog?.imageUrl) return [];
    return [{ productId: r.productId, barcode: row.catalog.barcode }];
  });
}
