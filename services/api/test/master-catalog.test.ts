import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { displayBarcode, formatPresentation, type MasterCatalog, MasterCatalogError, type MasterItem, parseItem } from "../src/modules/master-catalog/client";
import { bearer, createTestContext, type TestContext } from "./helpers";

const COCA: MasterItem = {
  gtin14: "07790895007217",
  barcode: "7790895007217",
  name: "Gaseosa Coca-Cola Sabor Original 1,75 Lt",
  brand: "Coca Cola",
  presentation: "1,75 L",
  category: { code: "bebidas", name: "Bebidas" },
  imageUrl: "https://cadena.example/coca.jpg",
};
const SIN_FOTO: MasterItem = { ...COCA, gtin14: "07790957000125", barcode: "7790957000125", name: "Fernet", imageUrl: null };

/** Catálogo falso: registra qué se pidió y sirve una foto generada. */
function fakeCatalog() {
  const calls: string[] = [];
  let down = false;
  const catalog: MasterCatalog = {
    async search(query) {
      calls.push(`search:${query}`);
      if (down) throw new MasterCatalogError("caído");
      return [COCA, SIN_FOTO].filter((i) => i.name.toLowerCase().includes(query.toLowerCase()));
    },
    async byCode(code) {
      calls.push(`code:${code}`);
      if (down) throw new MasterCatalogError("caído");
      return [COCA, SIN_FOTO].find((i) => i.gtin14.endsWith(code)) ?? null;
    },
    async fetchImage(url) {
      calls.push(`image:${url}`);
      return sharp({ create: { width: 800, height: 800, channels: 3, background: "#c00" } }).jpeg().toBuffer();
    },
  };
  return { catalog, calls, setDown: (v: boolean) => (down = v) };
}

let ctx: TestContext;
let dir: string;
let owner: string;
let stranger: string;
let merchantId: string;
let productId: string;
const fake = fakeCatalog();

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pedilo-catalog-"));
  ctx = await createTestContext({ media: { driver: "local", dir } }, { masterCatalog: fake.catalog });
  const admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  stranger = (await ctx.tokenFor()).token;
  const post = (url: string, token: string, payload: Record<string, unknown>) =>
    ctx.app.inject({ method: "POST", url, headers: bearer(token), payload });
  const rubro = (await post("/v1/admin/categories", admin, { kind: "MERCHANT", name: "Kiosco" })).json().id;
  merchantId = (
    await post("/v1/merchants", owner, {
      displayName: "Kiosco Catálogo",
      legalName: "Ana López",
      taxId: "20-12345678-6",
      categoryId: rubro,
      contactPhone: "3491 123456",
    })
  ).json().id;
  productId = (
    await post(`/v1/merchants/${merchantId}/menu/products`, owner, {
      name: COCA.name,
      priceMinor: 250000,
      barcode: COCA.barcode,
      variants: [],
      modifierGroups: [],
    })
  ).json().id;
});
afterAll(async () => {
  await ctx.close();
  await rm(dir, { recursive: true, force: true });
});

const search = (q: string, token = owner) =>
  ctx.app.inject({ method: "GET", url: `/v1/merchants/${merchantId}/master-catalog/search?q=${encodeURIComponent(q)}`, headers: bearer(token) });
const useImage = (barcode: string, token = owner) =>
  ctx.app.inject({
    method: "PUT",
    url: `/v1/merchants/${merchantId}/menu/products/${productId}/image/from-catalog`,
    headers: bearer(token),
    payload: { barcode },
  });

describe("catálogo maestro (ADR 0042)", () => {
  it("busca por texto y, con 8 a 14 dígitos, por código exacto", async () => {
    const byText = await search("coca");
    expect(byText.statusCode).toBe(200);
    expect(byText.json().items).toEqual([COCA]);
    const byCode = await search("7790895007217");
    expect(byCode.json().items).toEqual([COCA]);
    expect(fake.calls).toContain("code:7790895007217");
    expect((await search("0000000000000")).json().items).toEqual([]);
  });

  it("no deja buscar a quien no es del comercio", async () => {
    expect((await search("coca", stranger)).statusCode).not.toBe(200);
  });

  it("usar la foto: la baja, la reprocesa y la guarda en el almacenamiento propio", async () => {
    const res = await useImage(COCA.barcode);
    expect(res.statusCode).toBe(200);
    const imageUrl: string = res.json().imageUrl;
    // Nunca el link de la cadena: una foto propia, servida por Voyya.
    expect(imageUrl).toMatch(new RegExp(`^/media/merchants/${merchantId}/product-${productId}-[0-9a-f]{12}\\.l\\.webp$`));
    expect(fake.calls).toContain(`image:${COCA.imageUrl}`);
    const file = await ctx.app.inject({ method: "GET", url: imageUrl });
    expect((await sharp(file.rawPayload).metadata()).format).toBe("webp");
  });

  it("errores: ficha sin foto, código inexistente, usuario ajeno", async () => {
    const noImage = await useImage(SIN_FOTO.barcode);
    expect(noImage.statusCode).toBe(400);
    expect(noImage.json().error.details.reason).toBe("NO_IMAGE");
    expect((await useImage("1234567890123")).statusCode).toBe(404);
    const before = fake.calls.length;
    expect((await useImage(COCA.barcode, stranger)).statusCode).not.toBe(200);
    // Al ajeno se lo frena antes de consultar o bajar nada.
    expect(fake.calls.length).toBe(before);
  });

  it("si el catálogo no responde: 503 con un mensaje claro", async () => {
    fake.setDown(true);
    const res = await search("coca");
    fake.setDown(false);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("UNAVAILABLE");
  });

  it("sin catálogo configurado: 503", async () => {
    const other = await createTestContext();
    const { token } = await other.tokenFor();
    const res = await other.app.inject({
      method: "GET",
      url: `/v1/merchants/${merchantId}/master-catalog/search?q=coca`,
      headers: bearer(token),
    });
    await other.close();
    expect(res.statusCode).toBe(503);
    expect(res.json().error.details.reason).toBe("NOT_CONFIGURED");
  });
});

describe("lectura de fichas", () => {
  it("convierte el GTIN-14 al código del envase", () => {
    expect(displayBarcode("07790895007217")).toBe("7790895007217");
    // UPC-A (12 dígitos) queda como EAN-13 con un 0 adelante; con seis ceros es un EAN-8.
    expect(displayBarcode("00012345678905")).toBe("0012345678905");
    expect(displayBarcode("00000012345670")).toBe("12345670");
  });

  it("arma la presentación", () => {
    expect(formatPresentation(1750, "ml", 1)).toBe("1,75 L");
    expect(formatPresentation(500, "g", 6)).toBe("6 × 500 g");
    expect(formatPresentation(1000, "g", 1)).toBe("1 kg");
    expect(formatPresentation(null, "g", 1)).toBeNull();
  });

  it("acepta la categoría como texto, objeto o columnas, y descarta fotos que no son https", () => {
    const base = { gtin14: "07790895007217", nombre: "Coca", marca: "", presentacion_valor: null };
    expect(parseItem({ ...base, categoria: "Bebidas" })?.category).toEqual({ code: "bebidas", name: "Bebidas" });
    expect(parseItem({ ...base, categoria: { codigo: "almacen", nombre: "Almacén" } })?.category).toEqual({ code: "almacen", name: "Almacén" });
    expect(parseItem({ ...base, categoria_codigo: "lacteos", categoria_nombre: "Lácteos" })?.category).toEqual({ code: "lacteos", name: "Lácteos" });
    expect(parseItem({ ...base, categoria: null, imagen_url: "http://x/y.jpg" })).toMatchObject({ category: null, imageUrl: null, brand: null });
    expect(parseItem({ gtin14: "abc", nombre: "x" })).toBeNull();
  });
});
