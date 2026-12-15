import type { MasterCatalog, MasterItem } from "../master-catalog/client";

/**
 * Busca la ficha del catálogo maestro (ADR 0042) para un producto leído de la carta. Sin IA: solo
 * propone cuando hay UNA ficha clara.
 */

const UNITS: Array<[RegExp, string, number]> = [
  [/^(l|lts?|litros?)$/, "ml", 1000],
  [/^(ml|cc)$/, "ml", 1],
  [/^kgs?$/, "g", 1000],
  [/^(g|grs?)$/, "g", 1],
];
const FILLER = new Set(["de", "del", "la", "el", "con", "x", "y", "en", "por"]);

/** Palabras comparables: sin tildes, y los tamaños en una sola unidad («1,75 L» = «1750 ml»). */
function words(text: string): Set<string> {
  const sized = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/(\d+(?:[.,]\d+)?)\s*(litros?|lts?|l|ml|cc|grs?|g|kgs?)\b/g, (_, n: string, unit: string) => {
      const [, base, factor] = UNITS.find(([re]) => re.test(unit))!;
      return ` ${Math.round(Number(n.replace(",", ".")) * factor)}${base} `;
    });
  return new Set(sized.split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w)));
}

/** La única ficha que contiene todas las palabras del nombre, o null si hay dudas. */
export function clearMatch(name: string, items: MasterItem[]): MasterItem | null {
  const wanted = [...words(name)];
  if (wanted.length < 2) return null;
  const matches = items.filter((i) => {
    const has = words([i.name, i.brand, i.presentation].filter(Boolean).join(" "));
    return wanted.every((w) => has.has(w));
  });
  return matches.length === 1 ? matches[0]! : null;
}

const CONCURRENCY = 5;
const BUDGET_MS = 10_000;

/** Fichas para cada nombre. Es una ayuda: si el catálogo falla o tarda, sigue sin proponer. */
export async function findMatches(catalog: MasterCatalog, names: string[]): Promise<Array<MasterItem | null>> {
  const found: Array<MasterItem | null> = names.map(() => null);
  const deadline = Date.now() + BUDGET_MS;
  let next = 0;
  const work = async () => {
    while (next < names.length && Date.now() < deadline) {
      const i = next++;
      try {
        found[i] = clearMatch(names[i]!, await catalog.search(names[i]!.slice(0, 100), 20));
      } catch {
        // Catálogo caído: no tiene sentido seguir preguntando.
        next = names.length;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, work));
  return found;
}
