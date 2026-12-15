import { z } from "zod";

import type { AiConsumption } from "../ai/service";

/**
 * Leer una carta desde fotos (ADR 0075). El proveedor queda detrás de `MenuReader`: cambiarlo es
 * escribir otra implementación, no tocar el flujo.
 */

/** Por qué el modelo pide que una persona mire la fila. */
export const REVIEW_REASONS = ["PRICE_UNREADABLE", "PRICE_AMBIGUOUS", "NAME_UNCLEAR", "SIZES"] as const;

export const menuItemReadSchema = z.object({
  section: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  /** En pesos, como número: 9500. */
  price: z.number().nullable(),
  review: z.enum(REVIEW_REASONS).nullable(),
  reviewDetail: z.string().nullable(),
});
export type MenuItemRead = z.infer<typeof menuItemReadSchema>;

export interface MenuReading {
  items: MenuItemRead[];
  usage: AiConsumption;
}

export interface MenuReader {
  /** `images` en JPEG. `detail` = usar el modelo que lee mejor (y cuesta más). */
  read(images: Buffer[], detail: boolean): Promise<MenuReading>;
}

export class MenuReaderError extends Error {
  constructor(
    readonly reason: "UPSTREAM" | "REFUSED" | "INCOMPLETE" | "INVALID",
    message: string,
    /** Lo que se gastó igual, o null si el servicio no llegó a responder. */
    readonly usage: AiConsumption | null,
  ) {
    super(message);
    this.name = "MenuReaderError";
  }
}

export interface MenuRow {
  name: string;
  priceMinor: number | null;
  section: string | null;
  description: string | null;
  /** Motivo para revisarla a mano, o null. */
  review: string | null;
}

const REVIEW_TEXT: Record<(typeof REVIEW_REASONS)[number], string> = {
  PRICE_UNREADABLE: "No se lee el precio",
  PRICE_AMBIGUOUS: "No está claro el precio",
  NAME_UNCLEAR: "No se lee bien el nombre",
  SIZES: "Parece tener tamaños o gustos",
};
/** Menos de $100: casi seguro la carta abrevia los miles («9,5» = $9.500). */
const MIN_LIKELY_PRICE = 100;

const clean = (s: string | null, max: number) => s?.replace(/\s+/g, " ").trim().slice(0, max).trim() || null;

/** Lo que devolvió el modelo → filas con el formato de la importación de planillas (ADR 0041). */
export function toMenuRows(items: MenuItemRead[]): MenuRow[] {
  const seen = new Set<string>();
  const rows: MenuRow[] = [];
  for (const it of items) {
    // Sección y descripción se recortan al largo que acepta la importación. El nombre no: que se vea el error.
    const name = clean(it.name, 200);
    if (!name) continue;
    const price = it.price !== null && Number.isFinite(it.price) && it.price > 0 ? it.price : null;
    const section = clean(it.section, 80);
    const detail = clean(it.reviewDetail, 120);
    const review = it.review
      ? `${REVIEW_TEXT[it.review]}${detail ? `: ${detail}` : ""}`
      : price === null
        ? REVIEW_TEXT.PRICE_UNREADABLE
        : price < MIN_LIKELY_PRICE
          ? "Precio muy bajo: ¿faltan los miles?"
          : null;
    // Fotos que se pisan: el mismo plato, en la misma sección y al mismo precio, va una vez.
    const key = JSON.stringify([name.toLowerCase(), section?.toLowerCase(), price]);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ name, priceMinor: price === null ? null : Math.round(price * 100), section, description: clean(it.description, 500), review });
  }
  return rows;
}
