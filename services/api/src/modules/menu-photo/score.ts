import { normalizeName } from "../menu/service";
import type { MenuRow } from "./reader";

/** Comparar lo que leyó el modelo con lo que dice la carta de verdad (medición del ADR 0075). */

export interface ExpectedItem {
  name: string;
  priceMinor: number;
}

/** CSV `Nombre;Precio` con encabezado y el precio en pesos enteros («9500» o «9.500»). */
export function parseExpected(csv: string): ExpectedItem[] {
  return csv
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .flatMap((line, i) => {
      if (i === 0 || !line.trim()) return [];
      const [name = "", price = ""] = line.split(";").map((c) => c.trim());
      if (!name || !/^\d+$|^\d{1,3}(\.\d{3})+$/.test(price)) throw new Error(`esperado.csv, línea ${i + 1}: «${line}» no es Nombre;Precio`);
      return [{ name, priceMinor: Number(price.replaceAll(".", "")) * 100 }];
    });
}

export interface MenuScore {
  /** Filas que quedaron bien sin que nadie las toque. */
  correct: number;
  /** Productos de la carta más las filas que sobran. */
  total: number;
  wrong: string[];
}

export function scoreMenu(expected: ExpectedItem[], rows: MenuRow[]): MenuScore {
  const pending = [...rows];
  const wrong: string[] = [];
  let correct = 0;
  for (const e of expected) {
    const same = pending.filter((r) => normalizeName(r.name) === normalizeName(e.name));
    // Puede haber dos con el mismo nombre: primero la del mismo precio.
    const found = same.find((r) => r.priceMinor === e.priceMinor) ?? same[0];
    if (!found) {
      wrong.push(`falta: ${e.name}`);
      continue;
    }
    pending.splice(pending.indexOf(found), 1);
    if (found.priceMinor !== e.priceMinor) wrong.push(`precio: ${e.name} es ${e.priceMinor / 100} y leyó ${found.priceMinor === null ? "nada" : found.priceMinor / 100}`);
    else if (found.review) wrong.push(`para revisar: ${e.name} (${found.review})`);
    else correct++;
  }
  wrong.push(...pending.map((r) => `sobra: ${r.name}`));
  return { correct, total: expected.length + pending.length, wrong };
}
