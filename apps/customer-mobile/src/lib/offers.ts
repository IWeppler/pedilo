/**
 * Cómo se cuenta una oferta (ADR 0073): el descuento grande una sola vez y, abajo, a qué aplica con
 * nombres reales. El título que escribió el comercio solo se muestra si agrega algo.
 */

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * El título del comercio repite el descuento («10% off», «10% off en helados») o agrega algo
 * («Martes de pizza»). Si trae el mismo número o el mismo descuento, no se muestra.
 */
export function offerTitleAddsInfo(title: string, label: string): boolean {
  const t = plain(title);
  const l = plain(label);
  if (!t || t === l || t.includes(l)) return false;
  const figure = l.match(/\d[\d.]*\s*(%|x\d+)?/)?.[0]?.replace(/\s/g, "");
  return !(figure && t.replace(/\s/g, "").includes(figure));
}

/** «En todo el menú», «En Muzzarella», «En Muzzarella y Napolitana», «En Muzzarella y 3 productos más». */
export function offerScope(productNames: string[] | null | undefined): string {
  if (productNames == null) return "En todo el menú";
  const [first, second] = productNames;
  if (!first) return "En productos elegidos";
  if (productNames.length === 1) return `En ${first}`;
  if (productNames.length === 2) return `En ${first} y ${second}`;
  const rest = productNames.length - 1;
  return `En ${first} y ${rest} productos más`;
}
