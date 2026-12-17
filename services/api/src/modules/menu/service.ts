import { randomUUID } from "node:crypto";

import { fromPriceMinor, MenuLimits, MerchantStatus, validateMenuProduct } from "@pedilo/domain";
import { and, asc, eq, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";

import type { Db, DbOrTx, Tx } from "../../db/client";
import { groupBy } from "../../lib/group-by";
import { AppError, badRequest, conflict, ErrorCode, notFound } from "../../lib/errors";
import { media, mediaUrl, photoPath, processPhoto } from "../../lib/media";
import { type Actor, recordAudit } from "../audit/service";
import { categoryBranchIds, getCategory } from "../catalog/service";
import { findApprovedMerchantBySlug, getMerchantAccess, type PublicMerchantDto } from "../merchants/service";
import {
  comboItems,
  type MenuSectionRow,
  menuSections,
  type ModifierGroupRow,
  modifierGroups,
  type ModifierRow,
  modifiers,
  type ProductRow,
  products,
  type ProductVariantRow,
  productVariants,
} from "./schema";

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface SectionDto {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface VariantDto {
  id: string;
  name: string;
  priceMinor: number;
  available: boolean;
}

export interface ModifierDto {
  id: string;
  name: string;
  priceDeltaMinor: number;
  maxQuantity: number;
  available: boolean;
}

export interface ModifierGroupDto {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  modifiers: ModifierDto[];
}

export interface ProductDto {
  id: string;
  sectionId: string | null;
  categoryId: string | null;
  name: string;
  description: string | null;
  priceMinor: number;
  /** Precio "desde" para listados (variante disponible más barata o precio del producto). */
  fromPriceMinor: number;
  available: boolean;
  /** Solo mayores de 18 (alcohol, ADR 0037). */
  ageRestricted: boolean;
  active: boolean;
  sortOrder: number;
  /** Foto del producto (ADR 0017). Relativa a la API en modo local. */
  imageUrl: string | null;
  /** Código de barras o código interno (ADR 0041). Solo lo ve el comercio. */
  barcode: string | null;
  variants: VariantDto[];
  modifierGroups: ModifierGroupDto[];
  /**
   * Combo (ADR 0046): qué productos trae y cuántos de cada uno. Vacío = producto común.
   * `available` = el producto incluido está activo y disponible; si alguno no, el combo no se vende.
   */
  comboItems: Array<{ productId: string; name: string; quantity: number; available: boolean }>;
  createdAt: string;
  updatedAt: string;
}

export interface MenuDto {
  sections: SectionDto[];
  products: ProductDto[];
}

export interface PublicMenuSectionDto {
  /** null = productos sin sección ("Otros"). */
  id: string | null;
  name: string;
  products: Omit<ProductDto, "active" | "sortOrder" | "barcode" | "createdAt" | "updatedAt">[];
}

export interface PublicMerchantMenuDto {
  merchant: PublicMerchantDto;
  sections: PublicMenuSectionDto[];
}

const toSectionDto = (s: MenuSectionRow): SectionDto => ({
  id: s.id,
  name: s.name,
  sortOrder: s.sortOrder,
  active: s.active,
});

function assemble(
  rows: ProductRow[],
  variants: ProductVariantRow[],
  groups: ModifierGroupRow[],
  mods: ModifierRow[],
): ProductDto[] {
  const bySort = <T extends { sortOrder: number }>(a: T, b: T) => a.sortOrder - b.sortOrder;
  return rows.map((p) => {
    const vs = variants
      .filter((v) => v.productId === p.id)
      .sort(bySort)
      .map((v) => ({ id: v.id, name: v.name, priceMinor: v.priceMinor, available: v.available }));
    const gs = groups
      .filter((g) => g.productId === p.id)
      .sort(bySort)
      .map((g) => ({
        id: g.id,
        name: g.name,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        modifiers: mods
          .filter((m) => m.groupId === g.id)
          .sort(bySort)
          .map((m) => ({
            id: m.id,
            name: m.name,
            priceDeltaMinor: m.priceDeltaMinor,
            maxQuantity: m.maxQuantity,
            available: m.available,
          })),
      }));
    return {
      id: p.id,
      sectionId: p.sectionId,
      categoryId: p.categoryId,
      name: p.name,
      description: p.description,
      priceMinor: p.priceMinor,
      fromPriceMinor: fromPriceMinor({ priceMinor: p.priceMinor, variants: vs }),
      available: p.available,
      ageRestricted: p.ageRestricted,
      active: p.active,
      sortOrder: p.sortOrder,
      imageUrl: mediaUrl(p.imagePath),
      barcode: p.barcode,
      variants: vs,
      modifierGroups: gs,
      comboItems: [],
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  });
}

async function loadProducts(db: DbOrTx, merchantId: string, productIds?: string[]): Promise<ProductDto[]> {
  const rows = await db
    .select()
    .from(products)
    .where(
      productIds
        ? and(eq(products.merchantId, merchantId), inArray(products.id, productIds))
        : eq(products.merchantId, merchantId),
    )
    .orderBy(asc(products.sortOrder), asc(products.name));
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const [variants, groups] = await Promise.all([
    db.select().from(productVariants).where(inArray(productVariants.productId, ids)),
    db.select().from(modifierGroups).where(inArray(modifierGroups.productId, ids)),
  ]);
  const mods = groups.length
    ? await db.select().from(modifiers).where(inArray(modifiers.groupId, groups.map((g) => g.id)))
    : [];
  const list = assemble(rows, variants, groups, mods);
  const combos = await db.select().from(comboItems).where(inArray(comboItems.comboProductId, ids)).orderBy(asc(comboItems.sortOrder));
  if (combos.length === 0) return list;
  const parts = await db
    .select({ id: products.id, name: products.name, active: products.active, available: products.available })
    .from(products)
    .where(inArray(products.id, [...new Set(combos.map((c) => c.componentProductId))]));
  const byId = new Map(parts.map((p) => [p.id, p]));
  return list.map((p) => {
    const items = combos
      .filter((c) => c.comboProductId === p.id)
      .map((c) => {
        const part = byId.get(c.componentProductId)!;
        return { productId: part.id, name: part.name, quantity: c.quantity, available: part.active && part.available };
      });
    return items.length ? { ...p, comboItems: items } : p;
  });
}

/** Un combo se vende solo si él y todo lo que trae están disponibles (ADR 0046). */
const sellable = (p: ProductDto): ProductDto =>
  p.comboItems.length && p.comboItems.some((c) => !c.available) ? { ...p, available: false } : p;

async function loadProduct(db: DbOrTx, merchantId: string, productId: string): Promise<ProductDto> {
  const [product] = await loadProducts(db, merchantId, [productId]);
  if (!product) throw notFound("Producto");
  return product;
}

// ---------------------------------------------------------------------------
// Reglas
// ---------------------------------------------------------------------------

/** El catálogo se edita en cualquier estado salvo suspendido (ADR 0006). */
function assertCatalogEditable(status: MerchantStatus) {
  if (status === MerchantStatus.SUSPENDED) {
    throw conflict("El comercio está suspendido", { reason: "SUSPENDED" });
  }
}

/** Bloquea al comercio y valida que el dueño pueda cambiar el catálogo. */
export async function lockMenuForEdit(tx: Tx, merchantId: string, userId: string) {
  const access = await getMerchantAccess(tx, merchantId, userId, { owner: true, lock: true });
  assertCatalogEditable(access.status);
  return access;
}

async function assertSectionOfMerchant(db: DbOrTx, merchantId: string, sectionId: string) {
  const [row] = await db
    .select({ id: menuSections.id })
    .from(menuSections)
    .where(and(eq(menuSections.id, sectionId), eq(menuSections.merchantId, merchantId)));
  if (!row) throw badRequest("La sección no existe en este comercio", { field: "sectionId" });
}

async function assertProductCategory(db: DbOrTx, categoryId: string) {
  try {
    const category = await getCategory(db, categoryId);
    if (category.kind !== "PRODUCT" || !category.active) {
      throw badRequest("Categoría de producto inválida", { field: "categoryId" });
    }
  } catch (err) {
    if (err instanceof AppError && err.code === ErrorCode.NOT_FOUND) {
      throw badRequest("Categoría de producto inválida", { field: "categoryId" });
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------

/** Menú completo para el comercio (incluye pausados y archivados). */
export async function getMerchantMenu(db: Db, merchantId: string, userId: string): Promise<MenuDto> {
  await getMerchantAccess(db, merchantId, userId);
  const [sections, productList] = await Promise.all([
    db
      .select()
      .from(menuSections)
      .where(eq(menuSections.merchantId, merchantId))
      .orderBy(asc(menuSections.sortOrder), asc(menuSections.name)),
    loadProducts(db, merchantId),
  ]);
  return { sections: sections.map(toSectionDto), products: productList };
}

/**
 * Menú público de un comercio aprobado: secciones activas con sus productos activos
 * (los pausados aparecen con `available: false`). Sin sección → "Otros", al final.
 */
export async function getPublicMerchantMenu(db: Db, slug: string): Promise<PublicMerchantMenuDto> {
  const merchant = await findApprovedMerchantBySlug(db, slug);
  if (!merchant) throw notFound("Comercio");

  const [sections, productList] = await Promise.all([
    db
      .select()
      .from(menuSections)
      .where(and(eq(menuSections.merchantId, merchant.id), eq(menuSections.active, true)))
      .orderBy(asc(menuSections.sortOrder), asc(menuSections.name)),
    loadProducts(db, merchant.id),
  ]);
  const visible = productList
    .filter((p) => p.active)
    .map(sellable)
    .map(({ active: _a, sortOrder: _s, barcode: _b, createdAt: _c, updatedAt: _u, ...rest }) => rest);

  const result: PublicMenuSectionDto[] = sections
    .map((s) => ({ id: s.id, name: s.name, products: visible.filter((p) => p.sectionId === s.id) }))
    .filter((s) => s.products.length > 0);
  // Los productos de secciones desactivadas se ocultan; los que no tienen sección van a "Otros".
  const unsectioned = visible.filter((p) => p.sectionId === null);
  if (unsectioned.length > 0) result.push({ id: null, name: "Otros", products: unsectioned });
  return { merchant, sections: result };
}

/**
 * Para el módulo de pedidos: productos ACTIVOS del comercio con sus variantes y modificadores,
 * listos para `priceSelection`. Los ids que no existan o estén archivados no aparecen en el mapa.
 */
export async function getProductsForOrder(
  db: DbOrTx,
  merchantId: string,
  productIds: string[],
): Promise<Map<string, ProductDto>> {
  if (productIds.length === 0) return new Map();
  const list = await loadProducts(db, merchantId, [...new Set(productIds)]);
  return new Map(list.filter((p) => p.active).map((p) => [p.id, sellable(p)]));
}

// ---------------------------------------------------------------------------
// Secciones
// ---------------------------------------------------------------------------

export interface SectionInput {
  name: string;
  sortOrder?: number | undefined;
  active?: boolean | undefined;
}

export async function createSection(db: Db, merchantId: string, input: SectionInput, actor: Actor): Promise<SectionDto> {
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const [row] = await tx
      .insert(menuSections)
      .values({
        merchantId,
        name: input.name,
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
        ...(input.active !== undefined && { active: input.active }),
      })
      .returning();
    if (!row) throw new Error("insert sin resultado");
    const dto = toSectionDto(row);
    await recordAudit(tx, actor, { action: "menu.section.create", entityType: "menu_section", entityId: row.id, after: dto });
    return dto;
  });
}

export async function updateSection(
  db: Db,
  merchantId: string,
  sectionId: string,
  input: Partial<SectionInput>,
  actor: Actor,
): Promise<SectionDto> {
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const [current] = await tx
      .select()
      .from(menuSections)
      .where(and(eq(menuSections.id, sectionId), eq(menuSections.merchantId, merchantId)));
    if (!current) throw notFound("Sección");
    const [row] = await tx
      .update(menuSections)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
        ...(input.active !== undefined && { active: input.active }),
      })
      .where(eq(menuSections.id, sectionId))
      .returning();
    if (!row) throw notFound("Sección");
    const dto = toSectionDto(row);
    await recordAudit(tx, actor, {
      action: "menu.section.update",
      entityType: "menu_section",
      entityId: sectionId,
      before: toSectionDto(current),
      after: dto,
    });
    return dto;
  });
}

// ---------------------------------------------------------------------------
// Productos
// ---------------------------------------------------------------------------

export interface VariantInput {
  id?: string | undefined;
  name: string;
  priceMinor: number;
  available?: boolean | undefined;
}

export interface ModifierInput {
  id?: string | undefined;
  name: string;
  priceDeltaMinor: number;
  maxQuantity?: number | undefined;
  available?: boolean | undefined;
}

export interface ModifierGroupInput {
  id?: string | undefined;
  name: string;
  minSelect: number;
  maxSelect: number;
  modifiers: ModifierInput[];
}

export interface ProductInput {
  name: string;
  description?: string | null | undefined;
  sectionId?: string | null | undefined;
  categoryId?: string | null | undefined;
  priceMinor: number;
  available?: boolean | undefined;
  ageRestricted?: boolean | undefined;
  active?: boolean | undefined;
  sortOrder?: number | undefined;
  barcode?: string | null | undefined;
  variants: VariantInput[];
  modifierGroups: ModifierGroupInput[];
  /** Combo (ADR 0046): productos que trae. Omitido = no cambia; vacío = deja de ser combo. */
  comboItems?: Array<{ productId: string; quantity: number }> | undefined;
}

export const MAX_COMBO_ITEMS = 10;

/**
 * Guarda lo que trae un combo: productos activos del mismo comercio, sin repetir, sin combos
 * adentro y sin sí mismo. Un producto que ya está dentro de un combo no puede volverse combo.
 */
async function syncComboItems(tx: Tx, merchantId: string, productId: string, items: ProductInput["comboItems"]) {
  if (items === undefined) return;
  if (items.length > MAX_COMBO_ITEMS) throw badRequest(`Un combo trae hasta ${MAX_COMBO_ITEMS} productos`, { field: "comboItems" });
  const ids = items.map((i) => i.productId);
  if (new Set(ids).size !== ids.length) throw badRequest("Un producto está repetido en el combo: sumale cantidad", { field: "comboItems" });
  if (ids.includes(productId)) throw badRequest("Un combo no puede incluirse a sí mismo", { field: "comboItems" });
  if (items.some((i) => !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 20)) {
    throw badRequest("Cada producto del combo va de 1 a 20 unidades", { field: "comboItems" });
  }
  if (ids.length) {
    const parts = await tx
      .select({ id: products.id, active: products.active })
      .from(products)
      .where(and(eq(products.merchantId, merchantId), inArray(products.id, ids)));
    if (parts.length !== ids.length || parts.some((p) => !p.active)) {
      throw badRequest("Algún producto del combo no es de este comercio o está archivado", { field: "comboItems" });
    }
    const nested = await tx.select({ id: comboItems.comboProductId }).from(comboItems).where(inArray(comboItems.comboProductId, ids)).limit(1);
    if (nested.length) throw badRequest("Un combo no puede llevar otro combo", { field: "comboItems" });
    const inside = await tx.select({ id: comboItems.comboProductId }).from(comboItems).where(eq(comboItems.componentProductId, productId)).limit(1);
    if (inside.length) throw badRequest("Este producto ya está dentro de un combo: no puede ser un combo", { field: "comboItems" });
  }
  await tx.delete(comboItems).where(eq(comboItems.comboProductId, productId));
  if (items.length) {
    await tx.insert(comboItems).values(items.map((i, sortOrder) => ({ comboProductId: productId, componentProductId: i.productId, quantity: i.quantity, sortOrder })));
  }
}

/** Valida con las reglas de dominio (ADR 0006); las rutas del problema van en `details.problems`. */
function validateProductInput(input: ProductInput) {
  const problems = validateMenuProduct({
    name: input.name,
    priceMinor: input.priceMinor,
    variants: input.variants.map((v) => ({ name: v.name, priceMinor: v.priceMinor, available: v.available ?? true })),
    modifierGroups: input.modifierGroups.map((g) => ({
      name: g.name,
      minSelect: g.minSelect,
      maxSelect: g.maxSelect,
      modifiers: g.modifiers.map((m) => ({
        name: m.name,
        priceDeltaMinor: m.priceDeltaMinor,
        maxQuantity: m.maxQuantity ?? 1,
        available: m.available ?? true,
      })),
    })),
  });
  if (problems.length > 0) throw badRequest("El producto tiene errores", { problems });
}

async function assertReferences(tx: Tx, merchantId: string, input: Pick<ProductInput, "sectionId" | "categoryId">) {
  if (input.sectionId) await assertSectionOfMerchant(tx, merchantId, input.sectionId);
  if (input.categoryId) await assertProductCategory(tx, input.categoryId);
}

const unknownId = (kind: string, id: string) => badRequest(`${kind} inexistente en este producto`, { id });

/**
 * Sincroniza variantes y grupos/modificadores del producto con lo enviado:
 * con id → se actualiza (debe pertenecer a ESTE producto/grupo); sin id → se crea; lo que no vino → se borra.
 */
async function syncChildren(tx: Tx, productId: string, input: ProductInput) {
  // --- Variantes ---
  const existingVariants = await tx.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.productId, productId));
  const variantIds = new Set(existingVariants.map((v) => v.id));
  for (const v of input.variants) if (v.id && !variantIds.has(v.id)) throw unknownId("Variante", v.id);

  const keepVariants = input.variants.flatMap((v) => (v.id ? [v.id] : []));
  await tx
    .delete(productVariants)
    .where(
      keepVariants.length
        ? and(eq(productVariants.productId, productId), notInArray(productVariants.id, keepVariants))
        : eq(productVariants.productId, productId),
    );
  for (const [i, v] of input.variants.entries()) {
    const values = { name: v.name, priceMinor: v.priceMinor, available: v.available ?? true, sortOrder: i };
    if (v.id) await tx.update(productVariants).set(values).where(eq(productVariants.id, v.id));
    else await tx.insert(productVariants).values({ productId, ...values });
  }

  // --- Grupos y modificadores ---
  const existingGroups = await tx.select({ id: modifierGroups.id }).from(modifierGroups).where(eq(modifierGroups.productId, productId));
  const groupIds = new Set(existingGroups.map((g) => g.id));
  const existingMods = groupIds.size
    ? await tx
        .select({ id: modifiers.id, groupId: modifiers.groupId })
        .from(modifiers)
        .where(inArray(modifiers.groupId, [...groupIds]))
    : [];
  const modGroup = new Map(existingMods.map((m) => [m.id, m.groupId]));
  for (const g of input.modifierGroups) {
    if (g.id && !groupIds.has(g.id)) throw unknownId("Grupo", g.id);
    for (const m of g.modifiers) {
      if (m.id && (!g.id || modGroup.get(m.id) !== g.id)) throw unknownId("Opción", m.id);
    }
  }

  const keepGroups = input.modifierGroups.flatMap((g) => (g.id ? [g.id] : []));
  await tx
    .delete(modifierGroups)
    .where(
      keepGroups.length
        ? and(eq(modifierGroups.productId, productId), notInArray(modifierGroups.id, keepGroups))
        : eq(modifierGroups.productId, productId),
    );

  for (const [gi, g] of input.modifierGroups.entries()) {
    const groupValues = { name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, sortOrder: gi };
    let groupId = g.id;
    if (groupId) {
      await tx.update(modifierGroups).set(groupValues).where(eq(modifierGroups.id, groupId));
      const keepMods = g.modifiers.flatMap((m) => (m.id ? [m.id] : []));
      await tx
        .delete(modifiers)
        .where(keepMods.length ? and(eq(modifiers.groupId, groupId), notInArray(modifiers.id, keepMods)) : eq(modifiers.groupId, groupId));
    } else {
      const [created] = await tx.insert(modifierGroups).values({ productId, ...groupValues }).returning({ id: modifierGroups.id });
      groupId = created!.id;
    }
    for (const [mi, m] of g.modifiers.entries()) {
      const values = {
        name: m.name,
        priceDeltaMinor: m.priceDeltaMinor,
        maxQuantity: m.maxQuantity ?? 1,
        available: m.available ?? true,
        sortOrder: mi,
      };
      if (m.id) await tx.update(modifiers).set(values).where(eq(modifiers.id, m.id));
      else await tx.insert(modifiers).values({ groupId, ...values });
    }
  }
}

export async function createProduct(db: Db, merchantId: string, input: ProductInput, actor: Actor): Promise<ProductDto> {
  validateProductInput(input);
  // Al crear, ningún hijo puede traer id.
  if (input.variants.some((v) => v.id) || input.modifierGroups.some((g) => g.id || g.modifiers.some((m) => m.id))) {
    throw badRequest("Un producto nuevo no puede traer ids de variantes ni opciones");
  }
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    await assertReferences(tx, merchantId, input);
    const [row] = await tx
      .insert(products)
      .values({
        merchantId,
        name: input.name,
        description: input.description ?? null,
        sectionId: input.sectionId ?? null,
        categoryId: input.categoryId ?? null,
        priceMinor: input.priceMinor,
        ...(input.available !== undefined && { available: input.available }),
        ...(input.ageRestricted !== undefined && { ageRestricted: input.ageRestricted }),
        ...(input.active !== undefined && { active: input.active }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
        barcode: input.barcode ?? null,
      })
      .returning();
    if (!row) throw new Error("insert sin resultado");
    await syncChildren(tx, row.id, input);
    await syncComboItems(tx, merchantId, row.id, input.comboItems);
    const dto = await loadProduct(tx, merchantId, row.id);
    await recordAudit(tx, actor, { action: "menu.product.create", entityType: "product", entityId: row.id, after: dto });
    return dto;
  });
}

/** Reemplaza el producto completo (datos, variantes y modificadores). */
export async function replaceProduct(
  db: Db,
  merchantId: string,
  productId: string,
  input: ProductInput,
  actor: Actor,
): Promise<ProductDto> {
  validateProductInput(input);
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const before = await loadProduct(tx, merchantId, productId);
    await assertReferences(tx, merchantId, input);
    await tx
      .update(products)
      .set({
        name: input.name,
        description: input.description ?? null,
        sectionId: input.sectionId ?? null,
        categoryId: input.categoryId ?? null,
        priceMinor: input.priceMinor,
        available: input.available ?? before.available,
        ageRestricted: input.ageRestricted ?? before.ageRestricted,
        active: input.active ?? before.active,
        sortOrder: input.sortOrder ?? before.sortOrder,
        // Sin el campo, se conserva (clientes viejos); null lo borra.
        barcode: input.barcode === undefined ? before.barcode : input.barcode,
      })
      .where(eq(products.id, productId));
    await syncChildren(tx, productId, input);
    await syncComboItems(tx, merchantId, productId, input.comboItems);
    const dto = await loadProduct(tx, merchantId, productId);
    await recordAudit(tx, actor, { action: "menu.product.update", entityType: "product", entityId: productId, before, after: dto });
    return dto;
  });
}

/**
 * Foto del producto (ADR 0017): se procesa, se guarda con ruta nueva y se borra la anterior.
 * `bytes = null` la quita. Borrar el archivo viejo es best-effort (después de confirmar en la base).
 */
export async function setProductImage(
  db: Db,
  merchantId: string,
  productId: string,
  bytes: Buffer | null,
  actor: Actor,
): Promise<ProductDto> {
  const image = bytes ? await processPhoto(bytes, "product") : null;
  const path = image ? photoPath(merchantId, `product-${productId}`) : null;
  if (image && path) await media.putPhoto(path, image);

  let previous: string | null = null;
  try {
    const dto = await db.transaction(async (tx) => {
      await lockMenuForEdit(tx, merchantId, actor.userId);
      const [current] = await tx
        .select({ imagePath: products.imagePath })
        .from(products)
        .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
        .for("update");
      if (!current) throw notFound("Producto");
      previous = current.imagePath;
      await tx.update(products).set({ imagePath: path }).where(eq(products.id, productId));
      await recordAudit(tx, actor, {
        action: path ? "menu.product.image" : "menu.product.image_remove",
        entityType: "product",
        entityId: productId,
        before: { imagePath: previous },
        after: { imagePath: path },
      });
      return loadProduct(tx, merchantId, productId);
    });
    if (previous && previous !== path) await media.remove(previous).catch(() => undefined);
    return dto;
  } catch (err) {
    // No quedó asociada: no dejar el archivo huérfano.
    if (path) await media.remove(path).catch(() => undefined);
    throw err;
  }
}

/** Pausar / reanudar rápido, sin reenviar el producto completo (US-203). */
export async function setProductAvailability(
  db: Db,
  merchantId: string,
  productId: string,
  available: boolean,
  actor: Actor,
): Promise<ProductDto> {
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const [row] = await tx
      .update(products)
      .set({ available })
      .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
      .returning({ id: products.id });
    if (!row) throw notFound("Producto");
    await recordAudit(tx, actor, {
      action: available ? "menu.product.resume" : "menu.product.pause",
      entityType: "product",
      entityId: productId,
      after: { available },
    });
    return loadProduct(tx, merchantId, productId);
  });
}

/**
 * Comercios que venden algo de esa categoría de producto (o de su rama): productos activos y no
 * pausados. Lo usa el filtro por tipo de comida del inicio de la app (ADR 0027).
 */
export async function merchantIdsSellingCategory(db: DbOrTx, ...categoryIds: string[]): Promise<string[]> {
  const branch = await categoryBranchIds(db, ...categoryIds);
  if (branch.length === 0) return [];
  const rows = await db
    .selectDistinct({ merchantId: products.merchantId })
    .from(products)
    .where(and(inArray(products.categoryId, branch), eq(products.active, true), eq(products.available, true)));
  return rows.map((r) => r.merchantId);
}

// ---------------------------------------------------------------------------
// Inicio de la app: platos y nivel de precio (ADR 0028)
// ---------------------------------------------------------------------------

export interface CityDishDto {
  productId: string;
  name: string;
  imageUrl: string;
  fromPriceMinor: number;
  merchant: { slug: string; name: string; openNow: boolean };
}

export interface CityProductDto extends Omit<CityDishDto, "imageUrl"> { imageUrl: string | null }

/** De esos productos, los que hoy se pueden pedir en la ciudad, tengan o no foto. */
export async function listCityOrderableProducts(
  db: DbOrTx,
  cityMerchants: Array<{ id: string; slug: string; displayName: string; openNow: boolean }>,
  productIds: string[],
): Promise<CityProductDto[]> {
  if (!cityMerchants.length || !productIds.length) return [];
  const rows = await db.select({ product: products }).from(products)
    .leftJoin(menuSections, eq(menuSections.id, products.sectionId))
    .where(and(inArray(products.id, productIds), inArray(products.merchantId, cityMerchants.map((merchant) => merchant.id)),
      eq(products.active, true), eq(products.available, true), or(isNull(products.sectionId), eq(menuSections.active, true))));
  if (!rows.length) return [];
  const variants = await db.select({ productId: productVariants.productId, name: productVariants.name,
    priceMinor: productVariants.priceMinor, available: productVariants.available }).from(productVariants)
    .where(inArray(productVariants.productId, rows.map(({ product }) => product.id)));
  const byProduct = new Map<string, typeof variants>();
  for (const variant of variants) {
    const list = byProduct.get(variant.productId) ?? [];
    list.push(variant);
    byProduct.set(variant.productId, list);
  }
  const byMerchant = new Map(cityMerchants.map((merchant) => [merchant.id, merchant]));
  return rows.flatMap(({ product }) => {
    const choices = byProduct.get(product.id) ?? [];
    if (choices.length && !choices.some((variant) => variant.available)) return [];
    const merchant = byMerchant.get(product.merchantId)!;
    return [{ productId: product.id, name: product.name, imageUrl: mediaUrl(product.imagePath),
      fromPriceMinor: fromPriceMinor({ priceMinor: product.priceMinor, variants: choices }),
      merchant: { slug: merchant.slug, name: merchant.displayName, openNow: merchant.openNow } }];
  });
}

/** Precio de lista de cada producto: el suyo, o el de su variante disponible más barata. */
async function listPrices(db: DbOrTx, rows: Array<{ id: string; priceMinor: number }>): Promise<Map<string, number>> {
  if (rows.length === 0) return new Map();
  const vs = await db
    .select({ productId: productVariants.productId, name: productVariants.name, priceMinor: productVariants.priceMinor, available: productVariants.available })
    .from(productVariants)
    .where(inArray(productVariants.productId, rows.map((r) => r.id)));
  const byProduct = groupBy(vs, (v) => v.productId);
  return new Map(rows.map((r) => [r.id, fromPriceMinor({ priceMinor: r.priceMinor, variants: byProduct.get(r.id) ?? [] })]));
}

/**
 * «Platos para probar»: productos con foto, activos y no pausados, de los comercios dados (los de la
 * ciudad). Abiertos primero y repartidos entre comercios, para que uno con muchas fotos no tape al resto.
 */
export async function listCityDishes(
  db: DbOrTx,
  cityMerchants: Array<{ id: string; slug: string; displayName: string; openNow: boolean }>,
  limit = 12,
): Promise<CityDishDto[]> {
  if (cityMerchants.length === 0) return [];
  // Como mucho `limit` por comercio: con uno solo en la ciudad alcanzan para llenar la lista.
  const ranked = db
    .select({
      id: products.id,
      merchantId: products.merchantId,
      name: products.name,
      imagePath: products.imagePath,
      priceMinor: products.priceMinor,
      position: sql<number>`row_number() over (partition by ${products.merchantId} order by ${products.sortOrder}, ${products.name})`.mapWith(Number).as("position"),
    })
    .from(products)
    .where(
      and(
        inArray(products.merchantId, cityMerchants.map((m) => m.id)),
        eq(products.active, true),
        eq(products.available, true),
        isNotNull(products.imagePath),
      ),
    )
    .as("ranked");
  const rows = await db.select().from(ranked).where(lte(ranked.position, limit)).orderBy(asc(ranked.position));
  const byMerchant = groupBy(rows, (r) => r.merchantId);
  const ordered = [...cityMerchants].sort((a, b) => Number(b.openNow) - Number(a.openNow));

  // Una vuelta por comercio por ronda: el primero de cada uno, después el segundo…
  const picked: Array<{ p: (typeof rows)[number]; m: (typeof ordered)[number] }> = [];
  for (let round = 0; picked.length < limit; round++) {
    let added = false;
    for (const m of ordered) {
      const p = byMerchant.get(m.id)?.[round];
      if (!p || picked.length >= limit) continue;
      added = true;
      picked.push({ p, m });
    }
    if (!added) break;
  }
  const prices = await listPrices(db, picked.map(({ p }) => p));
  return picked.map(({ p, m }) => ({
    productId: p.id,
    name: p.name,
    imageUrl: mediaUrl(p.imagePath)!,
    fromPriceMinor: prices.get(p.id) ?? p.priceMinor,
    merchant: { slug: m.slug, name: m.displayName, openNow: m.openNow },
  }));
}

/**
 * Nivel de precio de cada comercio (1 = $, 2 = $$, 3 = $$$) según la mediana de sus precios de
 * lista. Umbrales en pesos, a revisar con la inflación: hasta $8.000, hasta $15.000, más.
 */
export const PRICE_LEVEL_LIMITS_MINOR = [800_000, 1_500_000] as const;

export async function merchantPriceLevels(db: DbOrTx, merchantIds: string[]): Promise<Map<string, 1 | 2 | 3>> {
  if (merchantIds.length === 0) return new Map();
  // La mediana la calcula la base: se pide en cada carga del inicio y traer todos los productos es lo más pesado.
  // El precio de lista es el mismo que en `fromPriceMinor`: la variante disponible más barata o, sin variantes, el suyo.
  // Nombres explícitos: en un select de una sola tabla, Drizzle les saca la tabla a las columnas y `id` sería el de la variante.
  const listPrice = sql`coalesce((select min(v.price_minor) from ${productVariants} v where v.product_id = "products"."id" and v.available), "products"."price_minor")`;
  const rows = await db
    .select({ merchantId: products.merchantId, median: sql<number>`percentile_disc(0.5) within group (order by ${listPrice})`.mapWith(Number) })
    .from(products)
    .where(and(inArray(products.merchantId, merchantIds), eq(products.active, true)))
    .groupBy(products.merchantId);
  const levels = new Map<string, 1 | 2 | 3>();
  for (const { merchantId, median } of rows) {
    levels.set(merchantId, median <= PRICE_LEVEL_LIMITS_MINOR[0] ? 1 : median <= PRICE_LEVEL_LIMITS_MINOR[1] ? 2 : 3);
  }
  return levels;
}

/** Cuáles de estos productos son del comercio (para validar promociones de otros módulos). */
export async function productIdsOfMerchant(db: DbOrTx, merchantId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.merchantId, merchantId), inArray(products.id, ids)));
  return new Set(rows.map((r) => r.id));
}

// ---------------------------------------------------------------------------
// Catálogo en tabla (ADR 0040): acciones masivas, precio rápido y duplicar
// ---------------------------------------------------------------------------

export type BulkProductAction =
  | { action: "pause" }
  | { action: "resume" }
  | { action: "archive" }
  | { action: "restore" }
  | { action: "move"; sectionId: string | null };

/**
 * Aplica una acción a varios productos del comercio en una sola transacción. Los ids que no son
 * del comercio hacen fallar todo (404): no se aplica a medias. «Eliminar» = archivar (los
 * productos no se borran; se restauran desde «Eliminados»).
 */
export async function bulkUpdateProducts(
  db: Db,
  merchantId: string,
  productIds: string[],
  input: BulkProductAction,
  actor: Actor,
): Promise<{ updated: number }> {
  const ids = [...new Set(productIds)];
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const owned = await productIdsOfMerchant(tx, merchantId, ids);
    if (owned.size !== ids.length) throw notFound("Producto");
    if (input.action === "move" && input.sectionId) await assertSectionOfMerchant(tx, merchantId, input.sectionId);

    const set =
      input.action === "pause"
        ? { available: false }
        : input.action === "resume"
          ? { available: true }
          : input.action === "archive"
            ? { active: false }
            : input.action === "restore"
              ? { active: true }
              : { sectionId: input.sectionId };
    await tx.update(products).set(set).where(and(eq(products.merchantId, merchantId), inArray(products.id, ids)));
    await recordAudit(tx, actor, {
      action: `menu.product.bulk_${input.action}`,
      entityType: "merchant",
      entityId: merchantId,
      after: { productIds: ids, ...set },
    });
    return { updated: ids.length };
  });
}

/** Cambiar solo el precio desde la tabla. Con variantes no aplica: el precio está en cada variante. */
export async function setProductPrice(
  db: Db,
  merchantId: string,
  productId: string,
  priceMinor: number,
  actor: Actor,
): Promise<ProductDto> {
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const before = await loadProduct(tx, merchantId, productId);
    if (before.variants.length > 0) {
      throw badRequest("El producto tiene variantes: el precio se edita en cada variante", { field: "priceMinor" });
    }
    await tx.update(products).set({ priceMinor }).where(eq(products.id, productId));
    await recordAudit(tx, actor, {
      action: "menu.product.price",
      entityType: "product",
      entityId: productId,
      before: { priceMinor: before.priceMinor },
      after: { priceMinor },
    });
    return loadProduct(tx, merchantId, productId);
  });
}

/**
 * Copia un producto con sus variantes y opciones («Hamburguesa simple» → «… (copia)»), justo
 * después del original. La foto no se copia: cada producto tiene la suya (ADR 0017).
 */
export async function duplicateProduct(db: Db, merchantId: string, productId: string, actor: Actor): Promise<ProductDto> {
  return db.transaction(async (tx) => {
    await lockMenuForEdit(tx, merchantId, actor.userId);
    const source = await loadProduct(tx, merchantId, productId);
    const name = `${source.name} (copia)`.slice(0, 80);
    const [row] = await tx
      .insert(products)
      .values({
        merchantId,
        name,
        description: source.description,
        sectionId: source.sectionId,
        categoryId: source.categoryId,
        priceMinor: source.priceMinor,
        ageRestricted: source.ageRestricted,
        available: source.available,
        active: true,
        sortOrder: source.sortOrder,
      })
      .returning();
    if (!row) throw new Error("insert sin resultado");
    await syncChildren(tx, row.id, {
      name,
      priceMinor: source.priceMinor,
      variants: source.variants.map(({ id: _id, ...v }) => v),
      modifierGroups: source.modifierGroups.map(({ id: _id, modifiers: mods, ...g }) => ({
        ...g,
        modifiers: mods.map(({ id: _mid, ...m }) => m),
      })),
    });
    await syncComboItems(tx, merchantId, row.id, source.comboItems.map((c) => ({ productId: c.productId, quantity: c.quantity })));
    const dto = await loadProduct(tx, merchantId, row.id);
    await recordAudit(tx, actor, {
      action: "menu.product.duplicate",
      entityType: "product",
      entityId: row.id,
      after: { ...dto, sourceProductId: productId },
    });
    return dto;
  });
}

// ---------------------------------------------------------------------------
// Importar planilla (ADR 0041)
// ---------------------------------------------------------------------------

export const IMPORT_MAX_ROWS = 2000;

export interface ImportRowInput {
  name: string;
  /** null = no se pudo leer el precio de la planilla (la fila queda con error). */
  priceMinor: number | null;
  barcode?: string | null | undefined;
  section?: string | null | undefined;
  description?: string | null | undefined;
}

export type ImportAction = "create" | "update" | "unchanged" | "error";

export interface ImportRowResult {
  index: number;
  action: ImportAction;
  /** Producto existente que se actualiza (o que queda igual). Al importar, también el que se creó. */
  productId: string | null;
  /** Estaba eliminado (archivado) y vuelve a la venta. */
  restores: boolean;
  /** Sección final del producto, o null si queda sin sección. */
  section: string | null;
  problems: string[];
}

export interface ImportResult {
  dryRun: boolean;
  summary: { create: number; update: number; unchanged: number; error: number; newSections: string[] };
  rows: ImportRowResult[];
}

/** Para comparar nombres: sin tildes, en minúsculas y con espacios simples. */
export const normalizeName = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const BARCODE_RE = /^[0-9A-Za-z-]{3,32}$/;
const clean = (s: string | null | undefined) => {
  const v = s?.replace(/\s+/g, " ").trim();
  return v ? v : null;
};

type ExistingProduct = {
  id: string;
  name: string;
  barcode: string | null;
  priceMinor: number;
  sectionId: string | null;
  description: string | null;
  active: boolean;
};

/**
 * Importa productos simples (nombre, precio, código, sección, descripción) desde una planilla.
 * Cada fila se reconoce primero por código de barras y si no por nombre: si existe, se actualiza;
 * si no, se crea. Las secciones que faltan se crean. Con `dryRun` solo devuelve el plan.
 * Las filas con error se informan y se saltean: el resto se importa igual.
 */
export async function importProducts(
  db: Db,
  merchantId: string,
  rows: ImportRowInput[],
  dryRun: boolean,
  actor: Actor,
): Promise<ImportResult> {
  return db.transaction(async (tx) => {
    if (dryRun) await getMerchantAccess(tx, merchantId, actor.userId, { owner: true });
    else await lockMenuForEdit(tx, merchantId, actor.userId);

    const [existing, sectionRows, variantRows] = await Promise.all([
      tx
        .select({
          id: products.id,
          name: products.name,
          barcode: products.barcode,
          priceMinor: products.priceMinor,
          sectionId: products.sectionId,
          description: products.description,
          active: products.active,
        })
        .from(products)
        .where(eq(products.merchantId, merchantId)),
      tx.select().from(menuSections).where(eq(menuSections.merchantId, merchantId)),
      tx
        .selectDistinct({ productId: productVariants.productId })
        .from(productVariants)
        .innerJoin(products, eq(products.id, productVariants.productId))
        .where(eq(products.merchantId, merchantId)),
    ]);
    const withVariants = new Set(variantRows.map((v) => v.productId));
    // Los activos primero: si hay uno activo y uno eliminado con el mismo código o nombre, gana el activo.
    const sorted = [...existing].sort((a, b) => Number(b.active) - Number(a.active));
    const byBarcode = new Map<string, ExistingProduct[]>();
    const byName = new Map<string, ExistingProduct[]>();
    for (const p of sorted) {
      if (p.barcode) byBarcode.set(p.barcode, [...(byBarcode.get(p.barcode) ?? []), p]);
      const n = normalizeName(p.name);
      byName.set(n, [...(byName.get(n) ?? []), p]);
    }
    const sectionByName = new Map(sectionRows.map((s) => [normalizeName(s.name), s]));
    const sectionName = new Map(sectionRows.map((s) => [s.id, s.name]));
    const newSections = new Map<string, string>(); // normalizado → como vino en la planilla
    const seen = new Map<string, number>();

    const plan = rows.map((raw, index) => {
      const problems: string[] = [];
      const name = clean(raw.name) ?? "";
      const barcode = clean(raw.barcode);
      const section = clean(raw.section);
      const description = clean(raw.description);
      if (name.length < 2) problems.push("Falta el nombre");
      else if (name.length > 80) problems.push("El nombre supera los 80 caracteres");
      if (raw.priceMinor === null || !Number.isInteger(raw.priceMinor)) problems.push("Precio inválido");
      else if (raw.priceMinor < 0 || raw.priceMinor > MenuLimits.MAX_PRICE_MINOR) problems.push("Precio fuera de rango");
      if (barcode && !BARCODE_RE.test(barcode)) problems.push("Código inválido (solo letras, números y guiones)");
      if (section && section.length > 80) problems.push("La sección supera los 80 caracteres");
      if (description && description.length > 500) problems.push("La descripción supera los 500 caracteres");

      const key = barcode ? `b:${barcode}` : `n:${normalizeName(name)}`;
      const firstAt = seen.get(key);
      if (name && firstAt !== undefined) problems.push(`Repetido: igual a la fila ${firstAt + 1}`);
      else if (name) seen.set(key, index);

      let match: ExistingProduct | undefined;
      if (problems.length === 0) {
        const byCode = barcode ? byBarcode.get(barcode) : undefined;
        // Sin código, por nombre. Con un código nuevo, también por nombre entre los cargados sin
        // código: así no se duplica lo que el comercio cargó a mano.
        const list = byCode ?? byName.get(normalizeName(name))?.filter((p) => !barcode || !p.barcode);
        const active = list?.filter((p) => p.active) ?? [];
        if (active.length > 1) {
          problems.push(`Hay ${active.length} productos con ese ${byCode ? "código" : "nombre"}; agregá el código de barras para distinguirlos`);
        } else if (list && list.length > 0) {
          match = list[0];
        }
        if (match && withVariants.has(match.id)) {
          problems.push("El producto tiene variantes: cambiá el precio desde el producto");
          match = undefined;
        }
      }

      const sectionKey = section ? normalizeName(section) : null;
      if (sectionKey && problems.length === 0 && !sectionByName.has(sectionKey) && !newSections.has(sectionKey)) {
        newSections.set(sectionKey, section!);
      }
      const finalSection = sectionKey
        ? (sectionByName.get(sectionKey)?.name ?? newSections.get(sectionKey) ?? section)
        : match?.sectionId
          ? (sectionName.get(match.sectionId) ?? null)
          : null;

      let action: ImportAction = "error";
      if (problems.length === 0) {
        if (!match) action = "create";
        else {
          const sameSection = !sectionKey || sectionByName.get(sectionKey)?.id === match.sectionId;
          const unchanged =
            match.active &&
            match.priceMinor === raw.priceMinor &&
            sameSection &&
            (!barcode || match.barcode === barcode) &&
            (!description || match.description === description) &&
            match.name === name;
          action = unchanged ? "unchanged" : "update";
        }
      }
      const result: ImportRowResult = {
        index,
        action,
        productId: match?.id ?? null,
        restores: !!match && !match.active && action === "update",
        section: finalSection,
        problems,
      };
      return { result, values: { name, priceMinor: raw.priceMinor ?? 0, barcode, sectionKey, description } };
    });

    const results = plan.map((p) => p.result);
    const summary = {
      create: results.filter((r) => r.action === "create").length,
      update: results.filter((r) => r.action === "update").length,
      unchanged: results.filter((r) => r.action === "unchanged").length,
      error: results.filter((r) => r.action === "error").length,
      newSections: [...newSections.values()],
    };
    if (dryRun) return { dryRun, summary, rows: results };

    // --- Aplicar ---
    let nextOrder = Math.max(0, ...sectionRows.map((s) => s.sortOrder + 1));
    const sectionId = new Map(sectionRows.map((s) => [normalizeName(s.name), s.id]));
    for (const [key, label] of newSections) {
      const [row] = await tx
        .insert(menuSections)
        .values({ merchantId, name: label, sortOrder: nextOrder++ })
        .returning({ id: menuSections.id });
      if (!row) throw new Error("insert sin resultado");
      sectionId.set(key, row.id);
    }
    // undefined = la fila no trae sección (al actualizar, se conserva la que tenía).
    const sid = (key: string | null) => (key ? (sectionId.get(key) ?? null) : undefined);

    const creates = plan.filter((p) => p.result.action === "create");
    for (const { result } of creates) result.productId = randomUUID();
    if (creates.length > 0) {
      await tx.insert(products).values(
        creates.map(({ result, values: v }) => ({
          id: result.productId!,
          merchantId,
          name: v.name,
          priceMinor: v.priceMinor,
          barcode: v.barcode,
          description: v.description,
          sectionId: sid(v.sectionKey) ?? null,
        })),
      );
    }
    for (const { result, values: v } of plan.filter((p) => p.result.action === "update")) {
      const section = sid(v.sectionKey);
      await tx
        .update(products)
        .set({
          name: v.name,
          priceMinor: v.priceMinor,
          active: true,
          ...(v.barcode && { barcode: v.barcode }),
          ...(v.description && { description: v.description }),
          ...(section !== undefined && { sectionId: section }),
        })
        .where(eq(products.id, result.productId!));
    }
    await recordAudit(tx, actor, { action: "menu.import", entityType: "merchant", entityId: merchantId, after: summary });
    return { dryRun, summary, rows: results };
  });
}
