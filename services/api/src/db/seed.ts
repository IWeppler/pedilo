/**
 * Datos iniciales: la ciudad piloto, los rubros con su categoría de comisión y las categorías
 * de producto (dos niveles: grupo y categoría). Sirve para desarrollo y para armar un entorno
 * nuevo. Idempotente: lo que ya existe (por slug) no se toca, así que lo editado desde el panel
 * de admin se conserva.
 */
import { MerchantCategory } from "@pedilo/domain";
import { and, eq, sql } from "drizzle-orm";

import { loadConfig } from "../config";
import { categories, cities } from "./schema";
import { createDb } from "./client";

const { db, close } = createDb(loadConfig().databaseUrl);

const merchantCategories = [
  // Los 7 tipos de local del inicio (ADR 0073). Emprendedores no va en el inicio: es el sello «Hecho en casa».
  { name: "Comida", slug: "gastronomia", commissionCategory: MerchantCategory.GASTRONOMY, sortOrder: 10, featuredOrder: 10 },
  { name: "Heladerías", slug: "heladerias", commissionCategory: MerchantCategory.GASTRONOMY, sortOrder: 20, featuredOrder: 20 },
  { name: "Panadería y pastelería", slug: "panaderias", commissionCategory: MerchantCategory.GASTRONOMY, sortOrder: 30, featuredOrder: 30 },
  { name: "Kiosco", slug: "kioscos", commissionCategory: MerchantCategory.KIOSK, sortOrder: 40, featuredOrder: 40 },
  { name: "Bebidas", slug: "bebidas", commissionCategory: MerchantCategory.KIOSK, sortOrder: 50, featuredOrder: 50 },
  { name: "Súper y almacén", slug: "supermercados", commissionCategory: MerchantCategory.SUPERMARKET, sortOrder: 60, featuredOrder: 60 },
  { name: "Farmacias", slug: "farmacias", commissionCategory: MerchantCategory.SUPERMARKET, sortOrder: 70, featuredOrder: 70 },
  { name: "Emprendedores", slug: "emprendedores", commissionCategory: MerchantCategory.ENTREPRENEUR, sortOrder: 90 },
];

/** Grupo → categorías. El slug sale del nombre; los de categoría llevan prefijo si se repetirían. */
const productCategories: { name: string; slug: string; children: [name: string, slug: string][] }[] = [
  {
    name: "Comidas",
    slug: "comidas",
    children: [
      ["Pizzas", "pizzas"],
      ["Empanadas", "empanadas"],
      ["Hamburguesas", "hamburguesas"],
      ["Lomitos y sándwiches", "lomitos-y-sandwiches"],
      ["Milanesas", "milanesas"],
      ["Minutas", "minutas"],
      ["Parrilla", "parrilla"],
      ["Pastas", "pastas"],
      ["Ensaladas y opciones livianas", "ensaladas"],
      ["Saludable", "saludable"],
      ["Viandas", "viandas"],
      ["Sushi", "sushi"],
      ["Comida árabe", "comida-arabe"],
      ["Platos del día", "platos-del-dia"],
      ["Guarniciones", "guarniciones"],
    ],
  },
  {
    name: "Dulce y café",
    slug: "dulces-y-cafeteria",
    children: [
      ["Helados", "helados"],
      ["Tortas y postres", "pasteleria"],
      ["Facturas y medialunas", "panaderia"],
      ["Pan", "pan"],
      ["Alfajores y budines", "alfajores-y-budines"],
      ["Box dulces", "box-dulces"],
      ["Cafetería", "cafeteria"],
    ],
  },
  {
    name: "Bebidas",
    slug: "bebidas",
    children: [
      ["Gaseosas y aguas", "gaseosas-y-aguas"],
      ["Jugos", "jugos"],
      ["Cervezas", "cervezas"],
      ["Vinos", "vinos"],
      ["Bebidas espirituosas", "espirituosas"],
      ["Energizantes", "energizantes"],
      ["Hielo", "hielo"],
    ],
  },
  {
    name: "Kiosco",
    slug: "kiosco",
    children: [
      ["Golosinas y chocolates", "golosinas"],
      ["Snacks", "snacks"],
      ["Galletitas", "galletitas"],
      ["Helados envasados", "helados-envasados"],
    ],
  },
  {
    name: "Súper",
    slug: "almacen-y-supermercado",
    children: [
      ["Almacén", "almacen"],
      ["Fiambrería y lácteos", "lacteos-y-fiambres"],
      ["Carnicería", "carnes"],
      ["Verdulería", "frutas-y-verduras"],
      ["Panificados", "panificados"],
      ["Congelados", "congelados"],
      ["Limpieza", "limpieza"],
      ["Perfumería e higiene", "perfumeria"],
      ["Mascotas", "mascotas"],
      ["Bebés", "bebes"],
    ],
  },
];

try {
  await db
    .insert(cities)
    .values({ name: "Tostado", slug: "tostado", province: "Santa Fe" })
    .onConflictDoNothing({ target: cities.slug });

  await db
    .insert(categories)
    .values(merchantCategories.map((c) => ({ ...c, kind: "MERCHANT" as const })))
    .onConflictDoNothing({ target: [categories.kind, categories.slug] });

  let productCount = 0;
  for (const [groupIndex, group] of productCategories.entries()) {
    await db
      .insert(categories)
      .values({ kind: "PRODUCT", name: group.name, slug: group.slug, sortOrder: (groupIndex + 1) * 10 })
      .onConflictDoNothing({ target: [categories.kind, categories.slug] });
    const [parent] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.kind, "PRODUCT"), eq(categories.slug, group.slug)));
    if (!parent) throw new Error(`No se pudo crear el grupo ${group.slug}`);

    await db
      .insert(categories)
      .values(
        group.children.map(([name, slug], i) => ({
          kind: "PRODUCT" as const,
          name,
          slug,
          parentId: parent.id,
          sortOrder: (i + 1) * 10,
        })),
      )
      .onConflictDoNothing({ target: [categories.kind, categories.slug] });
    productCount += 1 + group.children.length;
  }

  console.log(
    `Seed aplicado: ciudad Tostado, ${merchantCategories.length} rubros y ${productCount} categorías de producto (${productCategories.length} grupos).`,
  );
} finally {
  await close();
}
