import { parsePesosToMinor } from "./forms";

/**
 * Importar el catálogo desde una planilla (ADR 0041): leer CSV, adivinar qué columna es cada dato
 * y convertir las filas al cuerpo de `POST /merchants/{id}/menu/import`.
 */

export type ImportField = "name" | "price" | "barcode" | "section" | "description";
export type ColumnMapping = Record<ImportField, number | null>;

export const IMPORT_FIELDS: Array<{ field: ImportField; label: string; required: boolean }> = [
  { field: "name", label: "Nombre", required: true },
  { field: "price", label: "Precio de venta", required: true },
  { field: "barcode", label: "Código de barras", required: false },
  { field: "section", label: "Sección", required: false },
  { field: "description", label: "Descripción", required: false },
];

export type Cell = string | number | boolean | Date | null | undefined;

export interface ImportRow {
  name: string;
  priceMinor: number | null;
  barcode: string | null;
  section: string | null;
  description: string | null;
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// De más a menos específico: «precio de venta» le gana a «precio» (y a «precio de costo»).
const SYNONYMS: Record<ImportField, string[]> = {
  price: ["precio de venta", "precio venta", "pvp", "precio final", "precio publico", "precio al publico", "precio", "importe", "valor", "price"],
  barcode: ["codigo de barras", "cod barras", "codigo barras", "ean", "ean13", "upc", "gtin", "barcode", "codigo", "cod", "sku"],
  name: ["nombre del producto", "nombre", "producto", "articulo", "item", "detalle", "name"],
  section: ["seccion", "categoria", "rubro", "familia", "grupo", "section", "category"],
  description: ["descripcion", "description", "observaciones"],
};
// Columnas que se parecen a «precio» pero no son el de venta.
const NOT_PRICE = ["costo", "compra", "lista proveedor", "iva"];

/** Adivina qué columna es cada dato por el encabezado. Cada columna se usa una sola vez. */
export function guessMapping(headers: Cell[]): ColumnMapping {
  const folded = headers.map((h) => fold(String(h ?? "")));
  const used = new Set<number>();
  const mapping: ColumnMapping = { name: null, price: null, barcode: null, section: null, description: null };
  // Orden de asignación: lo inequívoco primero.
  for (const field of ["price", "barcode", "section", "name", "description"] as ImportField[]) {
    let best: { index: number; score: number } | null = null;
    folded.forEach((h, index) => {
      if (!h || used.has(index)) return;
      if (field === "price" && NOT_PRICE.some((w) => h.includes(w))) return;
      SYNONYMS[field].forEach((syn, rank) => {
        const score = h === syn ? 100 - rank : h.includes(syn) ? 50 - rank : 0;
        if (score > 0 && (!best || score > best.score)) best = { index, score };
      });
    });
    if (best) {
      mapping[field] = (best as { index: number }).index;
      used.add((best as { index: number }).index);
    }
  }
  // En los sistemas de caja «Descripción» suele ser el nombre del producto.
  if (mapping.name === null && mapping.description !== null) {
    mapping.name = mapping.description;
    mapping.description = null;
  }
  return mapping;
}

/** ¿La primera fila parece un encabezado? (ningún precio numérico y algún nombre de columna conocido) */
export function looksLikeHeader(row: Cell[]): boolean {
  const m = guessMapping(row);
  return m.name !== null || m.price !== null;
}

/** CSV con coma, punto y coma o tabulación (Excel en castellano exporta con «;»). Respeta comillas. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", "\t", ","]
    .map((d) => ({ d, n: firstLine.split(d).length }))
    .sort((a, b) => b.n - a.n)[0]!.d;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Texto de una celda. Los números enteros largos (códigos de barras en Excel) sin notación científica. */
export function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") return Number.isInteger(cell) ? cell.toFixed(0) : String(cell);
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell).replace(/\s+/g, " ").trim();
}

/** Precio de una celda → centavos; null si no se puede leer. Acepta 3500, "3.500", "$ 3.500,50". */
export function cellPriceMinor(cell: Cell): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) && cell >= 0 ? Math.round(cell * 100) : null;
  const minor = parsePesosToMinor(cellText(cell));
  return minor === undefined || Number.isNaN(minor) ? null : minor;
}

/** Filas de la planilla → filas para importar. Saltea las filas vacías. */
export function toImportRows(table: Cell[][], mapping: ColumnMapping, skipHeader: boolean): ImportRow[] {
  const at = (row: Cell[], field: ImportField) => (mapping[field] === null ? null : row[mapping[field]!]);
  const text = (row: Cell[], field: ImportField) => cellText(at(row, field)) || null;
  return table
    .slice(skipHeader ? 1 : 0)
    .filter((row) => row.some((c) => cellText(c) !== ""))
    .map((row) => ({
      name: text(row, "name") ?? "",
      priceMinor: cellPriceMinor(at(row, "price")),
      barcode: text(row, "barcode"),
      section: text(row, "section"),
      description: text(row, "description"),
    }));
}

/** Planilla de ejemplo para descargar (CSV con «;», que Excel en castellano abre en columnas). */
export const IMPORT_TEMPLATE_CSV =
  "﻿Nombre;Precio de venta;Código de barras;Sección;Descripción\r\n" +
  "Coca-Cola 1,5 L;3500;;Bebidas;\r\n" +
  "Alfajor triple;1200;;Golosinas;Chocolate negro\r\n" +
  "Hamburguesa completa;9000;;Hamburguesas;Con lechuga, tomate y huevo\r\n";
