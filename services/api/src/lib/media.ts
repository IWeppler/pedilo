import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";

import { LARGE_PHOTO_SUFFIX, thumbnailUrl } from "@pedilo/domain";
import sharp, { type Metadata } from "sharp";

import { badRequest } from "./errors";

/**
 * Fotos (ADR 0017): productos, logo y portada del comercio.
 *
 * - Siempre se reprocesan con sharp: se corrige la orientación, se descartan los metadatos
 *   (incluida la ubicación GPS de las fotos del celular), se achican y se guardan en WebP.
 * - Dónde se guardan es intercambiable: disco local en desarrollo (servido por la API en
 *   `/media/...`) o Supabase Storage en producción (bucket público).
 * - Las DTOs exponen URLs. En modo local son relativas (`/media/...`): cada cliente las resuelve
 *   contra la URL de la API que ya usa (localhost en la PC, la IP de la red en el celular).
 */

export interface MediaStorage {
  put(path: string, bytes: Buffer, contentType: string): Promise<void>;
  remove(path: string): Promise<void>;
  url(path: string): string;
  /** Solo el disco local: la API sirve los archivos. */
  read?(path: string): Promise<Buffer | null>;
}

export function createLocalStorage(dir: string): MediaStorage {
  const root = resolve(dir);
  const full = (path: string) => {
    const target = resolve(root, normalize(path));
    // Nunca fuera de la carpeta (p. ej. "../../.env").
    if (target !== root && !target.startsWith(root + sep)) throw badRequest("Ruta inválida");
    return target;
  };
  return {
    async put(path, bytes) {
      const target = full(path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    },
    async remove(path) {
      await rm(full(path), { force: true });
    },
    url: (path) => `/media/${path}`,
    async read(path) {
      try {
        return await readFile(full(path));
      } catch {
        return null;
      }
    },
  };
}

/**
 * Supabase Storage por su API REST, con la clave secreta (solo en el servidor). El bucket tiene
 * que existir y ser público: las fotos del menú son públicas por naturaleza.
 */
export function createSupabaseStorage(opts: { url: string; secretKey: string; bucket: string }): MediaStorage {
  const base = `${opts.url}/storage/v1/object`;
  const headers = { apikey: opts.secretKey, Authorization: `Bearer ${opts.secretKey}` };
  return {
    async put(path, bytes, contentType) {
      const res = await fetch(`${base}/${opts.bucket}/${path}`, {
        method: "POST",
        headers: { ...headers, "content-type": contentType, "x-upsert": "true", "cache-control": "max-age=31536000" },
        body: new Uint8Array(bytes),
      });
      if (!res.ok) throw new Error(`Supabase Storage respondió ${res.status}: ${await res.text()}`);
    },
    async remove(path) {
      const res = await fetch(`${base}/${opts.bucket}`, {
        method: "DELETE",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ prefixes: [path] }),
      });
      if (!res.ok) throw new Error(`Supabase Storage respondió ${res.status} al borrar: ${await res.text()}`);
    },
    url: (path) => `${base}/public/${opts.bucket}/${path}`,
  };
}

let storage: MediaStorage = createLocalStorage(".media");

/** Lo fija `app.ts` según la configuración. */
export function configureMedia(next: MediaStorage) {
  storage = next;
}
export const media = {
  put: (path: string, bytes: Buffer, type: string) => storage.put(path, bytes, type),
  /** Borra la foto y, si tiene, su versión chica. */
  remove: async (path: string) => {
    await Promise.all([...new Set([path, thumbnailUrl(path)])].map((p) => storage.remove(p)));
  },
  /** Guarda los dos tamaños; si uno falla no queda ninguno. */
  putPhoto: async (path: string, photo: Photo) => {
    const saved = await Promise.allSettled([
      storage.put(path, photo.large, "image/webp"),
      storage.put(thumbnailUrl(path), photo.small, "image/webp"),
    ]);
    const failed = saved.find((r) => r.status === "rejected");
    if (!failed) return;
    await media.remove(path).catch(() => undefined);
    throw failed.reason;
  },
  read: (path: string) => storage.read?.(path) ?? Promise.resolve(null),
  canServe: () => Boolean(storage.read),
};
/** URL pública de una foto guardada (o null). */
export const mediaUrl = (path: string | null | undefined): string | null => (path ? storage.url(path) : null);

// ---------------------------------------------------------------------------
// Procesamiento
// ---------------------------------------------------------------------------

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

// El servidor tiene un procesador y poca memoria: una foto de 12 MP abierta ocupa decenas de MB.
// Sin caché de sharp y de a dos por vez, varias subidas juntas esperan su turno en vez de tirarlo.
sharp.cache(false);
sharp.concurrency(1);
const MAX_PROCESSING = 2;
/** Un archivo de pocos KB puede abrirse en cientos de MB. El JPEG se achica mientras se lee; los demás, no. */
const MAX_PIXELS = { jpeg: 120_000_000, other: 50_000_000 };
let processing = 0;
const waiting: (() => void)[] = [];

function assertOpenable(meta: Metadata) {
  const limit = meta.format === "jpeg" ? MAX_PIXELS.jpeg : MAX_PIXELS.other;
  if ((meta.width ?? 0) * (meta.height ?? 0) > limit) throw badRequest("La imagen tiene demasiada resolución: subí una más chica", { field: "file" });
}

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (processing >= MAX_PROCESSING) await new Promise<void>((go) => waiting.push(go));
  else processing++;
  try {
    return await work();
  } finally {
    // El lugar pasa directo al que sigue; si no hay nadie, se libera.
    const next = waiting.shift();
    if (next) next();
    else processing--;
  }
}

export type ImageKind = "product" | "logo" | "cover" | "receipt";

const SIZES: Record<ImageKind, { width: number; height: number; fit: "inside" | "cover" }> = {
  product: { width: 1200, height: 1200, fit: "inside" },
  // Capturas de la app del banco: angostas y largas; el texto tiene que seguir leyéndose.
  receipt: { width: 1200, height: 3000, fit: "inside" },
  logo: { width: 512, height: 512, fit: "cover" },
  cover: { width: 1600, height: 640, fit: "cover" },
};

/** La versión chica de cada foto que se ve en listas (ADR 0095): a 3x alcanza para cómo las muestra la app. */
const SMALL_SIZES = {
  product: { width: 480, height: 480, fit: "inside" },
  logo: { width: 192, height: 192, fit: "cover" },
  cover: { width: 640, height: 256, fit: "cover" },
} as const;

export interface Photo {
  large: Buffer;
  small: Buffer;
}

/** Foto de producto, logo o portada: la grande y la chica. */
export async function processPhoto(input: Buffer, kind: keyof typeof SMALL_SIZES): Promise<Photo> {
  const large = await processImage(input, kind);
  const small = await inTurn(() => sharp(large).resize({ ...SMALL_SIZES[kind], withoutEnlargement: true }).webp({ quality: 75 }).toBuffer());
  return { large, small };
}

/** Valida que sea una imagen de verdad (no por la extensión) y la normaliza a WebP. */
export function processImage(input: Buffer, kind: ImageKind): Promise<Buffer> {
  return inTurn(() => toWebp(input, kind));
}

async function toWebp(input: Buffer, kind: ImageKind): Promise<Buffer> {
  let meta: Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw badRequest("El archivo no es una imagen válida", { field: "file" });
  }
  if (!meta.format || !["jpeg", "png", "webp", "heif", "avif"].includes(meta.format)) {
    throw badRequest("Formato no soportado: usá JPG, PNG o WebP", { field: "file" });
  }
  assertOpenable(meta);
  if ((meta.width ?? 0) < 200 || (meta.height ?? 0) < 200) {
    throw badRequest("La imagen es muy chica (mínimo 200 × 200)", { field: "file" });
  }
  const size = SIZES[kind];
  return sharp(input)
    .rotate() // orientación según EXIF, antes de descartar los metadatos
    .resize({ width: size.width, height: size.height, fit: size.fit, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}

/** Banners (ADR 0048): 2:1, se piden al menos 720 × 360 y se guardan en 1080 × 540 (pantallas 3x). */
export const BANNER = { minWidth: 720, minHeight: 360, width: 1080, height: 540, maxBytes: 2 * 1024 * 1024 } as const;

/**
 * Banner: JPG, PNG o WebP de hasta 2 MB. Se recorta a 2:1 alrededor del punto que eligió el
 * comercio (`focus`, de 0 a 100 en cada eje) y el recorte tiene que medir al menos 720 × 360.
 */
export function processBanner(input: Buffer, focus: { x: number; y: number }): Promise<Buffer> {
  return inTurn(() => cropBanner(input, focus));
}

async function cropBanner(input: Buffer, focus: { x: number; y: number }): Promise<Buffer> {
  if (input.length > BANNER.maxBytes) throw badRequest("La imagen pesa más de 2 MB", { field: "file" });
  let meta: Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw badRequest("El archivo no es una imagen válida", { field: "file" });
  }
  if (!meta.format || !["jpeg", "png", "webp"].includes(meta.format)) {
    throw badRequest("Formato no soportado: usá JPG, PNG o WebP", { field: "file" });
  }
  assertOpenable(meta);
  // Con orientación EXIF de costado, ancho y alto se intercambian.
  const sideways = (meta.orientation ?? 1) >= 5;
  const w = (sideways ? meta.height : meta.width) ?? 0;
  const h = (sideways ? meta.width : meta.height) ?? 0;
  const cropW = Math.min(w, h * 2);
  const cropH = Math.floor(cropW / 2);
  if (cropW < BANNER.minWidth || cropH < BANNER.minHeight) {
    throw badRequest(`La imagen tiene poca resolución: subí una de al menos ${BANNER.minWidth} × ${BANNER.minHeight} px`, {
      field: "file",
      reason: "LOW_RESOLUTION",
    });
  }
  const clamp = (v: number) => Math.min(100, Math.max(0, v)) / 100;
  const left = Math.round((w - cropW) * clamp(focus.x));
  const top = Math.round((h - cropH) * clamp(focus.y));
  return sharp(input)
    .rotate()
    .extract({ left, top, width: cropW, height: cropH })
    .resize({ width: BANNER.width, height: BANNER.height, fit: "cover", withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
}

/** Ruta nueva por cada subida: así las cachés (CDN, Expo Image) nunca muestran la foto vieja. */
export function mediaPath(merchantId: string, name: string, suffix = ".webp"): string {
  return join("merchants", merchantId, `${name}-${randomBytes(6).toString("hex")}${suffix}`).split(sep).join("/");
}

/** Ruta de una foto guardada en dos tamaños (`media.putPhoto`). */
export const photoPath = (merchantId: string, name: string) => mediaPath(merchantId, name, LARGE_PHOTO_SUFFIX);
