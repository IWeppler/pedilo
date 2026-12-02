/**
 * Fotos de la demo: logo y portada de cada comercio y foto de cada producto.
 *
 * - Platos, logos y portadas: Pixabay (fotos de uso libre). Se bajan y se suben a nuestro storage
 *   como cualquier foto: Pixabay no permite enlazar sus imágenes de forma permanente.
 * - Envasados (bebidas, kiosco, súper): primero la foto sugerida del catálogo maestro; si no hay,
 *   Pixabay.
 *
 * Pasa por `setMerchantImage` / `setProductImage`: mismo reprocesado a WebP que una subida real.
 * Idempotente: solo completa lo que no tiene foto. Los comercios en revisión se saltean (el
 * servicio no deja modificarlos).
 */
import { eq } from "drizzle-orm";

import { slugify } from "../lib/slug";
import type { MasterCatalog } from "../modules/master-catalog/client";
import { setMerchantImage } from "../modules/merchants/service";
import { setProductImage } from "../modules/menu/service";
import { devUserId } from "../scripts/dev-users";
import type { Db } from "./client";
import { DEMO_MERCHANTS } from "./demo-data";
import { merchants, products } from "./schema";

/** De dónde salen las fotos. `index` elige otra foto del mismo resultado (para no repetir). */
export interface DemoImageSource {
  photo(query: string, opts: { index: number; horizontal?: boolean }): Promise<Buffer | null>;
  packaged?(productName: string): Promise<Buffer | null>;
}

/** [logo, portada] por comercio. Búsquedas en inglés: Pixabay encuentra mucho más. */
const MERCHANT_QUERIES: Record<string, [logo: string, cover: string]> = {
  "La Esquina de Tostado": ["pizza slice", "pizzeria pizza oven"],
  "Burger Club": ["burger", "burger restaurant"],
  "Heladería Polo Norte": ["ice cream cone", "gelato shop"],
  "Kiosco 24 hs El Sol": ["colorful candy", "convenience store snacks"],
  "Súper Don Luis": ["grocery basket", "supermarket aisle"],
  "Panadería La Espiga": ["bread loaf", "bakery bread shelves"],
  "Tortas de Marta": ["cake slice", "cakes pastry shop"],
  "Rotisería El Gaucho": ["roast chicken", "rotisserie food"],
  "Verdulería Doña Rosa": ["vegetables basket", "vegetable market"],
  "Café Central Gálvez": ["coffee cup", "cafe interior"],
};

const PRODUCT_QUERIES: Record<string, string> = {
  "Coca-Cola 1,5 L": "cola bottle",
  "Sprite 1,5 L": "lemon soda bottle",
  "Agua mineral 500 ml": "water bottle",
  "Cerveza Quilmes 1 L": "beer bottle",
  Muzzarella: "cheese pizza",
  Napolitana: "pizza tomato basil",
  "Fugazzeta rellena": "onion pizza",
  Calabresa: "pepperoni pizza",
  "Carne cortada a cuchillo": "empanadas",
  Pollo: "baked empanada",
  "Jamón y queso": "empanadas plate",
  Humita: "corn empanada",
  "Clásica": "hamburger lettuce tomato",
  "Doble cheddar": "double cheeseburger bacon",
  Veggie: "veggie burger",
  "Papas fritas": "french fries",
  "Aros de cebolla": "onion rings",
  "Helado por peso": "ice cream tub",
  "Almendrado (porción)": "almond ice cream cake",
  "Torta helada": "ice cream cake",
  "Alfajor triple": "alfajor",
  "Chocolate con leche 100 g": "milk chocolate bar",
  "Caramelos surtidos (bolsa)": "hard candies",
  "Papas fritas 150 g": "potato chips",
  "Maní salado 200 g": "salted peanuts",
  "Energizante 473 ml": "energy drink can",
  "Yerba mate 1 kg": "yerba mate",
  "Fideos tirabuzón 500 g": "fusilli pasta",
  "Arroz largo fino 1 kg": "rice grains",
  "Aceite de girasol 1,5 L": "sunflower oil bottle",
  "Azúcar 1 kg": "sugar bowl",
  "Leche entera 1 L": "milk bottle",
  "Yogur bebible frutilla 1 L": "strawberry yogurt",
  "Queso cremoso (por kg)": "cheese block",
  "Lavandina 2 L": "bleach bottle",
  "Detergente 750 ml": "dish soap",
  "Facturas surtidas (docena)": "pastries assortment",
  "Pan francés (1 kg)": "french bread",
  "Chipá (1/4 kg)": "cheese bread balls",
  Chocotorta: "chocolate layer cake",
  "Lemon pie": "lemon meringue pie",
  "Brownie con merengue": "brownie meringue",
  "Milanesa con papas": "breaded cutlet fries",
  "Pollo al spiedo (1/2)": "roast chicken",
  "Café con leche": "latte cup",
  "Tostado de jamón y queso": "ham cheese toasted sandwich",
  "Medialunas (x3)": "croissants",
};

/** Productos envasados: se busca primero en el catálogo maestro. */
const PACKAGED = new Set([
  "Coca-Cola 1,5 L",
  "Sprite 1,5 L",
  "Agua mineral 500 ml",
  "Cerveza Quilmes 1 L",
  "Alfajor triple",
  "Chocolate con leche 100 g",
  "Papas fritas 150 g",
  "Maní salado 200 g",
  "Energizante 473 ml",
  "Yerba mate 1 kg",
  "Fideos tirabuzón 500 g",
  "Arroz largo fino 1 kg",
  "Aceite de girasol 1,5 L",
  "Azúcar 1 kg",
  "Leche entera 1 L",
  "Yogur bebible frutilla 1 L",
  "Lavandina 2 L",
  "Detergente 750 ml",
]);

/** Pixabay (https://pixabay.com/api/docs/). Baja la versión grande (1280 px) del resultado elegido. */
export function pixabaySource(apiKey: string, catalog: MasterCatalog | null): DemoImageSource {
  const cache = new Map<string, string[]>();
  async function download(url: string): Promise<Buffer> {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`La foto respondió ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  return {
    async photo(query, { index, horizontal }) {
      const key = `${query}|${horizontal ? "h" : "a"}`;
      let urls = cache.get(key);
      if (!urls) {
        const params = new URLSearchParams({
          key: apiKey,
          q: query,
          image_type: "photo",
          safesearch: "true",
          per_page: "10",
          orientation: horizontal ? "horizontal" : "all",
        });
        const res = await fetch(`https://pixabay.com/api/?${params}`, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`Pixabay respondió ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const json = (await res.json()) as { hits?: Array<{ largeImageURL?: string }> };
        urls = (json.hits ?? []).map((h) => h.largeImageURL).filter((u): u is string => Boolean(u));
        cache.set(key, urls);
      }
      if (urls.length === 0) return null;
      return download(urls[index % urls.length]!);
    },
    async packaged(productName) {
      if (!catalog) return null;
      const items = await catalog.search(productName, 5);
      const withImage = items.find((i) => i.imageUrl);
      return withImage ? catalog.fetchImage(withImage.imageUrl!) : null;
    },
  };
}

export interface DemoImagesSummary {
  merchantImages: number;
  productImages: number;
  /** Lo que no se pudo (sin resultados o error), para mostrarlo al final. */
  failed: string[];
}

export async function seedDemoImages(db: Db, source: DemoImageSource): Promise<DemoImagesSummary> {
  const summary: DemoImagesSummary = { merchantImages: 0, productImages: 0, failed: [] };

  async function attempt(label: string, fn: () => Promise<boolean>) {
    try {
      if (await fn()) return true;
      summary.failed.push(`${label}: sin resultados`);
    } catch (err) {
      summary.failed.push(`${label}: ${(err as Error).message}`);
    }
    return false;
  }

  for (const m of DEMO_MERCHANTS) {
    if (m.status === "PENDING_REVIEW") continue;
    const [row] = await db.select().from(merchants).where(eq(merchants.slug, slugify(m.name)));
    if (!row) continue;
    const actor = { userId: devUserId(m.owner), requestId: "seed-demo-images" };
    const [logoQuery, coverQuery] = MERCHANT_QUERIES[m.name] ?? [m.name, m.name];

    if (!row.logoPath) {
      const ok = await attempt(`${m.name} / logo`, async () => {
        const bytes = await source.photo(logoQuery, { index: 1 });
        if (bytes) await setMerchantImage(db, row.id, "logo", bytes, actor);
        return Boolean(bytes);
      });
      if (ok) summary.merchantImages++;
    }
    if (!row.coverPath) {
      const ok = await attempt(`${m.name} / portada`, async () => {
        const bytes = await source.photo(coverQuery, { index: 0, horizontal: true });
        if (bytes) await setMerchantImage(db, row.id, "cover", bytes, actor);
        return Boolean(bytes);
      });
      if (ok) summary.merchantImages++;
    }

    const rows = await db.select({ id: products.id, name: products.name, imagePath: products.imagePath }).from(products).where(eq(products.merchantId, row.id));
    for (const p of rows) {
      if (p.imagePath) continue;
      const ok = await attempt(`${m.name} / ${p.name}`, async () => {
        if (PACKAGED.has(p.name) && source.packaged) {
          // La foto del catálogo puede faltar o ser muy chica: en ese caso, Pixabay.
          const fromCatalog = await source.packaged(p.name).catch(() => null);
          if (fromCatalog) {
            const used = await setProductImage(db, row.id, p.id, fromCatalog, actor).then(
              () => true,
              () => false,
            );
            if (used) return true;
          }
        }
        const bytes = await source.photo(PRODUCT_QUERIES[p.name] ?? p.name, { index: 0 });
        if (bytes) await setProductImage(db, row.id, p.id, bytes, actor);
        return Boolean(bytes);
      });
      if (ok) summary.productImages++;
    }
  }
  return summary;
}
