/**
 * Catálogo maestro (ADR 0042): fichas de productos de súper (código, nombre, marca, presentación,
 * categoría y foto sugerida) que viven en un proyecto de Supabase aparte, en el esquema
 * `catalogo_maestro`. No tiene tablas expuestas: se lee solo por funciones (RPC) con la clave
 * publishable. Pedilo no lo copia: consulta al cargar un producto.
 */

export interface MasterCategory {
  code: string;
  name: string;
}

export interface MasterItem {
  /** GTIN-14 tal como lo guarda el catálogo (con ceros a la izquierda). */
  gtin14: string;
  /** El código como lo imprime el envase: EAN-13, o EAN-8 si es corto. */
  barcode: string;
  name: string;
  brand: string | null;
  /** «1,75 L», «6 × 500 g»… null si el catálogo no la tiene. */
  presentation: string | null;
  category: MasterCategory | null;
  /** Foto sugerida, en el servidor de la cadena. Nunca se publica tal cual: se baja al aceptarla. */
  imageUrl: string | null;
}

export interface MasterCatalog {
  search(query: string, limit: number): Promise<MasterItem[]>;
  byCode(code: string): Promise<MasterItem | null>;
  /** Baja una foto sugerida. Solo se llama con una URL que devolvió el catálogo. */
  fetchImage(url: string): Promise<Buffer>;
}

export class MasterCatalogError extends Error {}

/** Solo dígitos, de 8 a 14: lo que se escanea o se tipea como código. */
export const looksLikeBarcode = (q: string) => /^\d{8,14}$/.test(q.trim());

/** GTIN-14 → el código del envase: EAN-13 (o EAN-8 si es de 8 dígitos). */
export function displayBarcode(gtin14: string): string {
  const digits = gtin14.replace(/^0+/, "");
  if (digits.length <= 8) return digits.padStart(8, "0");
  return digits.length < 13 ? digits.padStart(13, "0") : digits;
}

const UNITS: Record<string, string> = { g: "g", kg: "kg", ml: "ml", l: "L", lt: "L", un: "u.", m: "m", m2: "m²", cc: "cc" };

export function formatPresentation(value: unknown, unit: unknown, pack: unknown): string | null {
  const v = typeof value === "string" ? Number(value) : value;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || typeof unit !== "string" || !unit) return null;
  let amount = v;
  let u = unit.toLowerCase();
  // 1750 ml → 1,75 L; 1000 g → 1 kg
  if (u === "ml" && amount >= 1000) [amount, u] = [amount / 1000, "l"];
  else if (u === "g" && amount >= 1000) [amount, u] = [amount / 1000, "kg"];
  const text = `${amount.toLocaleString("es-AR", { maximumFractionDigits: 2 })} ${UNITS[u] ?? u}`;
  const n = typeof pack === "string" ? Number(pack) : pack;
  return typeof n === "number" && Number.isInteger(n) && n > 1 ? `${n} × ${text}` : text;
}

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * La categoría puede venir como texto, como objeto `{ codigo, nombre }` o en dos columnas
 * (`categoria_codigo`, `categoria_nombre`): se acepta cualquiera de las tres.
 */
function parseCategory(row: Record<string, unknown>): MasterCategory | null {
  const raw = row.categoria;
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const name = typeof o.nombre === "string" ? o.nombre : typeof o.name === "string" ? o.name : null;
    const code = typeof o.codigo === "string" ? o.codigo : typeof o.code === "string" ? o.code : name ? slug(name) : null;
    return name && code ? { code, name } : null;
  }
  const name = typeof row.categoria_nombre === "string" ? row.categoria_nombre : typeof raw === "string" ? raw : null;
  if (!name?.trim()) return null;
  const code = typeof row.categoria_codigo === "string" && row.categoria_codigo ? row.categoria_codigo : slug(name);
  return { code, name: name.trim() };
}

export function parseItem(row: Record<string, unknown>): MasterItem | null {
  const gtin14 = typeof row.gtin14 === "string" ? row.gtin14 : null;
  const name = typeof row.nombre === "string" ? row.nombre.trim() : "";
  if (!gtin14 || !/^\d{8,14}$/.test(gtin14) || !name) return null;
  const image = typeof row.imagen_url === "string" && row.imagen_url.startsWith("https://") ? row.imagen_url : null;
  return {
    gtin14,
    barcode: displayBarcode(gtin14),
    name,
    brand: typeof row.marca === "string" && row.marca.trim() ? row.marca.trim() : null,
    presentation: formatPresentation(row.presentacion_valor, row.presentacion_unidad, row.presentacion_pack),
    category: parseCategory(row),
    imageUrl: image,
  };
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function createSupabaseMasterCatalog(opts: { url: string; key: string; timeoutMs?: number }): MasterCatalog {
  const base = `${opts.url.replace(/\/+$/, "")}/rest/v1/rpc`;
  const timeout = opts.timeoutMs ?? 6000;
  const headers = {
    apikey: opts.key,
    Authorization: `Bearer ${opts.key}`,
    "content-type": "application/json",
    "accept-profile": "catalogo_maestro",
    "content-profile": "catalogo_maestro",
  };

  async function rpc(fn: string, body: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    let res: Response;
    try {
      res = await fetch(`${base}/${fn}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
    } catch (err) {
      throw new MasterCatalogError(`El catálogo no respondió (${fn}): ${(err as Error).message}`);
    }
    if (!res.ok) throw new MasterCatalogError(`El catálogo respondió ${res.status} (${fn}): ${(await res.text()).slice(0, 200)}`);
    const json: unknown = await res.json();
    return Array.isArray(json) ? (json as Record<string, unknown>[]) : [];
  }

  return {
    async search(query, limit) {
      const rows = await rpc("buscar", { p_query: query, p_limite: Math.min(Math.max(limit, 1), 50) });
      return rows.map(parseItem).filter((i): i is MasterItem => i !== null);
    },
    async byCode(code) {
      const rows = await rpc("por_codigo", { p_codigo: code });
      return rows.map(parseItem).find((i): i is MasterItem => i !== null) ?? null;
    },
    async fetchImage(url) {
      if (!url.startsWith("https://")) throw new MasterCatalogError("La foto sugerida no es https");
      let res: Response;
      try {
        res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "image/*" } });
      } catch (err) {
        throw new MasterCatalogError(`No se pudo bajar la foto: ${(err as Error).message}`);
      }
      if (!res.ok) throw new MasterCatalogError(`La foto respondió ${res.status}`);
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > MAX_IMAGE_BYTES) throw new MasterCatalogError("La foto es demasiado grande");
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES) throw new MasterCatalogError("La foto es demasiado grande");
      return bytes;
    },
  };
}
