import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { merchants } from "../src/db/schema";
import { auditRowsFor, bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
let admin: string;
let owner: string;
let stranger: string;
let merchantId: string;
let merchantSlug: string;
let productCategoryId: string;
let merchantCategoryId: string;
let cityId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, token?: string, payload?: Body) =>
  ctx.app.inject({
    method,
    url,
    ...(token && { headers: bearer(token) }),
    ...(payload !== undefined && { payload }),
  });

const menuUrl = () => `/v1/merchants/${merchantId}/menu`;

const pizzaBody = (over: Body = {}): Body => ({
  name: "Muzzarella",
  description: "Salsa de tomate y muzzarella",
  priceMinor: 900000,
  variants: [
    { name: "Chica", priceMinor: 600000 },
    { name: "Grande", priceMinor: 900000 },
  ],
  modifierGroups: [
    {
      name: "Masa",
      minSelect: 1,
      maxSelect: 1,
      modifiers: [
        { name: "Común", priceDeltaMinor: 0 },
        { name: "Integral", priceDeltaMinor: 50000 },
      ],
    },
    {
      name: "Extras",
      minSelect: 0,
      maxSelect: 3,
      modifiers: [{ name: "Extra queso", priceDeltaMinor: 80000, maxQuantity: 2 }],
    },
  ],
  ...over,
});

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  stranger = (await ctx.tokenFor()).token;

  cityId = (await req("POST", "/v1/admin/cities", admin, { name: "Tostado", province: "Santa Fe" })).json().id;
  merchantCategoryId = (
    await req("POST", "/v1/admin/categories", admin, { kind: "MERCHANT", name: "Gastronomía", commissionCategory: "GASTRONOMY" })
  ).json().id;
  productCategoryId = (await req("POST", "/v1/admin/categories", admin, { kind: "PRODUCT", name: "Pizzas" })).json().id;

  const merchant = (
    await req("POST", "/v1/merchants", owner, {
      displayName: "Pizzería Don Pepe",
      legalName: "José Pérez",
      taxId: "20-12345678-6",
      categoryId: merchantCategoryId,
      contactPhone: "3491 123456",
    })
  ).json();
  merchantId = merchant.id;
  merchantSlug = merchant.slug;
});
afterAll(() => ctx.close());

describe("secciones y productos (comercio en borrador)", () => {
  let sectionId: string;
  let pizzaId: string;

  it("crea secciones; el menú arranca vacío", async () => {
    const res = await req("POST", `${menuUrl()}/sections`, owner, { name: "Pizzas", sortOrder: 1 });
    expect(res.statusCode).toBe(201);
    sectionId = res.json().id;
    const menu = (await req("GET", menuUrl(), owner)).json();
    expect(menu).toEqual({ sections: [expect.objectContaining({ name: "Pizzas", active: true })], products: [] });
  });

  it("crea un producto con variantes y modificadores; el precio desde es la variante más barata", async () => {
    const res = await req("POST", `${menuUrl()}/products`, owner, pizzaBody({ sectionId, categoryId: productCategoryId }));
    expect(res.statusCode).toBe(201);
    const p = res.json();
    pizzaId = p.id;
    expect(p).toMatchObject({ name: "Muzzarella", sectionId, fromPriceMinor: 600000, available: true, active: true });
    expect(p.variants.map((v: { name: string }) => v.name)).toEqual(["Chica", "Grande"]);
    expect(p.modifierGroups[0]).toMatchObject({ name: "Masa", minSelect: 1, maxSelect: 1 });
    expect(p.modifierGroups[1].modifiers[0]).toMatchObject({ name: "Extra queso", maxQuantity: 2, available: true });
  });

  it("producto simple sin sección", async () => {
    const res = await req("POST", `${menuUrl()}/products`, owner, {
      name: "Coca-Cola 1,5 L",
      priceMinor: 350000,
      variants: [],
      modifierGroups: [],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ sectionId: null, fromPriceMinor: 350000 });
  });

  it("las reglas de dominio se validan en el servidor con detalle", async () => {
    const res = await req(
      "POST",
      `${menuUrl()}/products`,
      owner,
      pizzaBody({
        variants: [
          { name: "Chica", priceMinor: 1 },
          { name: "chica ", priceMinor: 2 },
        ],
        modifierGroups: [{ name: "Masa", minSelect: 2, maxSelect: 1, modifiers: [{ name: "Común", priceDeltaMinor: 0 }] }],
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.problems).toEqual(
      expect.arrayContaining([
        { issue: "DUPLICATE_VARIANT", path: "variants.1" },
        { issue: "INVALID_SELECT_RANGE", path: "modifierGroups.0" },
      ]),
    );
  });

  it("reemplazar conserva los ids enviados, crea los nuevos y borra los que faltan", async () => {
    const current = (await req("GET", menuUrl(), owner)).json().products.find((p: { id: string }) => p.id === pizzaId);
    const chica = current.variants[0];
    const masa = current.modifierGroups[0];
    const res = await req(
      "PUT",
      `${menuUrl()}/products/${pizzaId}`,
      owner,
      pizzaBody({
        sectionId,
        variants: [
          { id: chica.id, name: "Chica", priceMinor: 650000 },
          { name: "Mediana", priceMinor: 800000 },
        ],
        modifierGroups: [
          {
            id: masa.id,
            name: "Masa",
            minSelect: 1,
            maxSelect: 1,
            modifiers: [{ id: masa.modifiers[0].id, name: "Común", priceDeltaMinor: 0 }],
          },
        ],
      }),
    );
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p.variants).toEqual([
      expect.objectContaining({ id: chica.id, name: "Chica", priceMinor: 650000 }),
      expect.objectContaining({ name: "Mediana" }),
    ]);
    expect(p.modifierGroups).toHaveLength(1);
    expect(p.modifierGroups[0]).toMatchObject({ id: masa.id, modifiers: [{ id: masa.modifiers[0].id }] });
  });

  it("no se pueden usar ids de otro producto", async () => {
    const other = (
      await req("POST", `${menuUrl()}/products`, owner, {
        name: "Fugazzeta",
        priceMinor: 1,
        variants: [{ name: "Única", priceMinor: 1 }],
        modifierGroups: [],
      })
    ).json();
    const res = await req("PUT", `${menuUrl()}/products/${pizzaId}`, owner, {
      ...pizzaBody(),
      variants: [{ id: other.variants[0].id, name: "Robada", priceMinor: 1 }],
    });
    expect(res.statusCode).toBe(400);
  });

  it("un producto nuevo no puede traer ids de hijos", async () => {
    const res = await req("POST", `${menuUrl()}/products`, owner, {
      ...pizzaBody(),
      variants: [{ id: crypto.randomUUID(), name: "X", priceMinor: 1 }],
    });
    expect(res.statusCode).toBe(400);
  });

  it("valida sección del comercio y categoría de tipo producto", async () => {
    const foreignSection = await req("POST", `${menuUrl()}/products`, owner, pizzaBody({ sectionId: crypto.randomUUID() }));
    expect(foreignSection.statusCode).toBe(400);
    const wrongKind = await req("POST", `${menuUrl()}/products`, owner, pizzaBody({ categoryId: merchantCategoryId }));
    expect(wrongKind.statusCode).toBe(400);
    expect(wrongKind.json().error.details).toMatchObject({ field: "categoryId" });
  });

  it("pausar y reanudar queda auditado", async () => {
    const paused = await req("PATCH", `${menuUrl()}/products/${pizzaId}/availability`, owner, { available: false });
    expect(paused.json().available).toBe(false);
    await req("PATCH", `${menuUrl()}/products/${pizzaId}/availability`, owner, { available: true });
    const actions = (await auditRowsFor(ctx.db, pizzaId)).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["menu.product.create", "menu.product.update", "menu.product.pause", "menu.product.resume"]));
  });

  it("un usuario ajeno no ve ni edita el menú (404)", async () => {
    expect((await req("GET", menuUrl(), stranger)).statusCode).toBe(404);
    expect((await req("POST", `${menuUrl()}/sections`, stranger, { name: "Hack" })).statusCode).toBe(404);
    expect((await req("PATCH", `${menuUrl()}/products/${pizzaId}/availability`, stranger, { available: false })).statusCode).toBe(404);
  });
});

describe("catálogo en tabla: masivas, precio rápido y duplicar (ADR 0040)", () => {
  const simple = (name: string) => ({ name, priceMinor: 100000, variants: [], modifierGroups: [] });
  let a: string;
  let b: string;
  let sectionId: string;

  beforeAll(async () => {
    sectionId = (await req("POST", `${menuUrl()}/sections`, owner, { name: "Kiosco" })).json().id;
    a = (await req("POST", `${menuUrl()}/products`, owner, simple("Alfajor"))).json().id;
    b = (await req("POST", `${menuUrl()}/products`, owner, simple("Chicle"))).json().id;
  });

  const find = async (id: string) =>
    (await req("GET", menuUrl(), owner)).json().products.find((p: { id: string }) => p.id === id);

  it("pausa, mueve, elimina (archiva) y restaura varios a la vez", async () => {
    const bulk = (payload: Body) => req("POST", `${menuUrl()}/products/bulk`, owner, payload);
    expect((await bulk({ productIds: [a, b], action: "pause" })).json()).toEqual({ updated: 2 });
    expect(await find(a)).toMatchObject({ available: false });
    await bulk({ productIds: [a, b], action: "move", sectionId });
    expect(await find(b)).toMatchObject({ sectionId, available: false });
    await bulk({ productIds: [a], action: "archive" });
    expect(await find(a)).toMatchObject({ active: false });
    await bulk({ productIds: [a, b], action: "restore" });
    await bulk({ productIds: [a, b], action: "resume" });
    await bulk({ productIds: [a, b], action: "move", sectionId: null });
    expect(await find(a)).toMatchObject({ active: true, available: true, sectionId: null });
  });

  it("todo o nada: un id ajeno o una sección ajena no cambian nada", async () => {
    const res = await req("POST", `${menuUrl()}/products/bulk`, owner, { productIds: [a, crypto.randomUUID()], action: "pause" });
    expect(res.statusCode).toBe(404);
    expect(await find(a)).toMatchObject({ available: true });
    const badSection = await req("POST", `${menuUrl()}/products/bulk`, owner, {
      productIds: [a],
      action: "move",
      sectionId: crypto.randomUUID(),
    });
    expect(badSection.statusCode).toBe(400);
    expect((await req("POST", `${menuUrl()}/products/bulk`, stranger, { productIds: [a], action: "pause" })).statusCode).toBe(404);
  });

  it("precio rápido: solo sin variantes", async () => {
    const res = await req("PATCH", `${menuUrl()}/products/${a}/price`, owner, { priceMinor: 150000 });
    expect(res.json()).toMatchObject({ priceMinor: 150000, fromPriceMinor: 150000 });
    const withVariants = (await req("POST", `${menuUrl()}/products`, owner, pizzaBody({ name: "Napolitana" }))).json().id;
    expect((await req("PATCH", `${menuUrl()}/products/${withVariants}/price`, owner, { priceMinor: 1 })).statusCode).toBe(400);
  });

  it("duplica con variantes y opciones nuevas, sin foto", async () => {
    const source = (await req("POST", `${menuUrl()}/products`, owner, pizzaBody({ name: "Fugazzeta", sectionId }))).json();
    const res = await req("POST", `${menuUrl()}/products/${source.id}/duplicate`, owner);
    expect(res.statusCode).toBe(201);
    const copy = res.json();
    expect(copy).toMatchObject({ name: "Fugazzeta (copia)", sectionId, priceMinor: source.priceMinor, imageUrl: null });
    expect(copy.variants.map((v: { name: string }) => v.name)).toEqual(["Chica", "Grande"]);
    expect(copy.modifierGroups[0].modifiers).toHaveLength(2);
    expect(copy.variants[0].id).not.toBe(source.variants[0].id);
    // Archivar los de prueba para no ensuciar el menú público de los tests siguientes.
    await req("POST", `${menuUrl()}/products/bulk`, owner, {
      productIds: [a, b, source.id, copy.id],
      action: "archive",
    });
  });
});

describe("código de barras e importación de planilla (ADR 0041)", () => {
  const imp = (rows: Body[], dryRun: boolean, token = owner) =>
    req("POST", `${menuUrl()}/import`, token, { dryRun, rows });
  const menu = async () => (await req("GET", menuUrl(), owner)).json();
  let colaId: string;

  it("el código de barras se guarda, se conserva si no se manda y no se publica", async () => {
    const res = await req("POST", `${menuUrl()}/products`, owner, {
      name: "Pepsi 1,5 L",
      priceMinor: 350000,
      barcode: "7790895000997",
      variants: [],
      modifierGroups: [],
    });
    expect(res.statusCode).toBe(201);
    colaId = res.json().id;
    expect(res.json().barcode).toBe("7790895000997");
    const kept = await req("PUT", `${menuUrl()}/products/${colaId}`, owner, {
      name: "Pepsi 1,5 L",
      priceMinor: 350000,
      variants: [],
      modifierGroups: [],
    });
    expect(kept.json().barcode).toBe("7790895000997");
    const bad = await req("POST", `${menuUrl()}/products`, owner, {
      name: "Raro",
      priceMinor: 1,
      barcode: "con espacios",
      variants: [],
      modifierGroups: [],
    });
    expect(bad.statusCode).toBe(400);
  });

  it("la vista previa reconoce por código y por nombre, marca errores y no cambia nada", async () => {
    await req("POST", `${menuUrl()}/products`, owner, { name: "Pancho", priceMinor: 200000, variants: [], modifierGroups: [] });
    const res = await imp(
      [
        { name: "Pepsi 1.5", priceMinor: 380000, barcode: "7790895000997" }, // por código → update
        { name: "pancho", priceMinor: 200000 }, // por nombre (sin tildes/mayúsculas) → update del nombre
        { name: "Sprite 2,25 L", priceMinor: 390000, barcode: "7790895001000", section: "Bebidas frías" }, // nuevo
        { name: "Agua 2 L", priceMinor: null }, // precio ilegible
        { name: "Sprite otra", priceMinor: 1, barcode: "7790895001000" }, // repetido en la planilla
        { name: "Muzzarella", priceMinor: 1 }, // tiene variantes
      ],
      true,
    );
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.rows.map((r: { action: string }) => r.action)).toEqual(["update", "update", "create", "error", "error", "error"]);
    expect(body.rows[0].productId).toBe(colaId);
    expect(body.rows[2].section).toBe("Bebidas frías");
    expect(body.rows[4].problems[0]).toMatch(/fila 3/);
    expect(body.summary).toMatchObject({ create: 1, update: 2, error: 3, newSections: ["Bebidas frías"] });
    const after = await menu();
    expect(after.products.find((p: { id: string }) => p.id === colaId).priceMinor).toBe(350000);
    expect(after.sections.map((s: { name: string }) => s.name)).not.toContain("Bebidas frías");
  });

  it("importar aplica las filas válidas, crea secciones y restaura eliminados", async () => {
    await req("POST", `${menuUrl()}/products/bulk`, owner, { productIds: [colaId], action: "archive" });
    const res = await imp(
      [
        { name: "Pepsi 1,5 L", priceMinor: 380000, barcode: "7790895000997", section: "Bebidas frías" },
        { name: "Sprite 2,25 L", priceMinor: 390000, barcode: "7790895001000", section: "bebidas FRIAS" },
        { name: "", priceMinor: 1 },
      ],
      false,
    );
    expect(res.json().summary).toMatchObject({ create: 1, update: 1, error: 1, newSections: ["Bebidas frías"] });
    expect(res.json().rows[0].restores).toBe(true);
    const after = await menu();
    const section = after.sections.find((s: { name: string }) => s.name === "Bebidas frías");
    expect(after.sections.filter((s: { name: string }) => s.name.toLowerCase().startsWith("bebidas fr"))).toHaveLength(1);
    const cola = after.products.find((p: { id: string }) => p.id === colaId);
    expect(cola).toMatchObject({ priceMinor: 380000, active: true, sectionId: section.id });
    expect(after.products.find((p: { barcode: string | null }) => p.barcode === "7790895001000")).toMatchObject({
      name: "Sprite 2,25 L",
      sectionId: section.id,
    });
    expect((await auditRowsFor(ctx.db, merchantId)).map((r) => r.action)).toContain("menu.import");

    // Re-importar lo mismo no cambia nada.
    const again = await imp([{ name: "Pepsi 1,5 L", priceMinor: 380000, barcode: "7790895000997" }], true);
    expect(again.json().rows[0].action).toBe("unchanged");

    // Dejar fuera del menú público lo creado acá.
    const ids = after.products
      .filter((p: { name: string }) => ["Pepsi 1,5 L", "Sprite 2,25 L", "Pancho"].includes(p.name))
      .map((p: { id: string }) => p.id);
    await req("POST", `${menuUrl()}/products/bulk`, owner, { productIds: ids, action: "archive" });
  });

  it("un usuario ajeno no puede importar", async () => {
    expect((await imp([{ name: "X", priceMinor: 1 }], true, stranger)).statusCode).toBe(404);
  });
});

describe("menú público", () => {
  it("un comercio no aprobado no se publica", async () => {
    expect((await req("GET", `/v1/public/merchants/${merchantSlug}`)).statusCode).toBe(404);
  });

  it("aprobado: muestra secciones activas, «Otros» al final, oculta archivados y secciones inactivas", async () => {
    // Completa el alta y aprueba.
    const branch = (
      await req("POST", `/v1/merchants/${merchantId}/branches`, owner, { name: "Centro", cityId, addressLine: "San Martín 123" })
    ).json();
    await req("PUT", `/v1/merchants/${merchantId}/branches/${branch.id}/hours`, owner, {
      ranges: [{ weekday: 5, opensAt: "20:00", closesAt: "01:00" }],
    });
    await req("POST", `/v1/merchants/${merchantId}/submit`, owner);
    expect((await req("POST", `/v1/admin/merchants/${merchantId}/approve`, admin)).statusCode).toBe(200);

    // Una sección oculta con un producto, y un producto archivado.
    const hidden = (await req("POST", `${menuUrl()}/sections`, owner, { name: "Ocultos", active: false })).json();
    await req("POST", `${menuUrl()}/products`, owner, { name: "Secreto", priceMinor: 1, sectionId: hidden.id, variants: [], modifierGroups: [] });
    await req("POST", `${menuUrl()}/products`, owner, { name: "Archivado", priceMinor: 1, active: false, variants: [], modifierGroups: [] });

    const res = await req("GET", `/v1/public/merchants/${merchantSlug}`);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.merchant).toMatchObject({ displayName: "Pizzería Don Pepe", branches: [expect.objectContaining({ name: "Centro" })] });
    expect(body.merchant).not.toHaveProperty("taxId");
    expect(body.sections.map((s: { name: string }) => s.name)).toEqual(["Pizzas", "Otros"]);
    const names = body.sections.flatMap((s: { products: Array<{ name: string }> }) => s.products.map((p) => p.name));
    expect(names).toEqual(expect.arrayContaining(["Muzzarella", "Coca-Cola 1,5 L"]));
    expect(names).not.toContain("Secreto");
    expect(names).not.toContain("Archivado");
    expect(body.sections[0].products[0]).not.toHaveProperty("active");
  });

  it("el catálogo se puede editar con el comercio aprobado, no suspendido", async () => {
    expect((await req("POST", `${menuUrl()}/sections`, owner, { name: "Bebidas" })).statusCode).toBe(201);
    await ctx.db.update(merchants).set({ status: "SUSPENDED" }).where(eq(merchants.id, merchantId));
    const res = await req("POST", `${menuUrl()}/sections`, owner, { name: "Postres" });
    expect(res.statusCode).toBe(409);
    expect((await req("GET", `/v1/public/merchants/${merchantSlug}`)).statusCode).toBe(404);
  });
});
