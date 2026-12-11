import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("preserva las posiciones de comida y agrega los rubros en el orden que ya tenían", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE categories (
      id integer primary key, kind text not null, slug text not null, name text not null,
      sort_order integer not null default 0, featured_order integer,
      CONSTRAINT categories_featured_check CHECK (featured_order IS NULL OR (kind = 'PRODUCT' AND featured_order >= 0))
    );
    INSERT INTO categories (id, kind, slug, name, sort_order, featured_order) VALUES
      (1, 'PRODUCT', 'pizzas', 'Pizzas', 30, 5),
      (2, 'PRODUCT', 'hamburguesas', 'Hamburguesas', 10, 70),
      (3, 'PRODUCT', 'oculta', 'Oculta', 0, null),
      (4, 'MERCHANT', 'gastronomia', 'Gastronomía', 10, null),
      (5, 'MERCHANT', 'kioscos', 'Kioscos', 20, null),
      (6, 'MERCHANT', 'supermercados', 'Supermercados', 30, null),
      (7, 'MERCHANT', 'electronica', 'Electrónica', 40, null),
      (8, 'MERCHANT', 'emprendedores', 'Emprendedores', 50, null);`);
    await db.exec(await readFile(new URL("../drizzle/0054_categorias_del_inicio.sql", import.meta.url), "utf8"));
    expect((await db.query("SELECT slug, featured_order FROM categories ORDER BY id")).rows).toEqual([
      { slug: "pizzas", featured_order: 5 }, { slug: "hamburguesas", featured_order: 70 },
      { slug: "oculta", featured_order: null }, { slug: "gastronomia", featured_order: null },
      { slug: "kioscos", featured_order: 80 }, { slug: "supermercados", featured_order: 90 },
      { slug: "electronica", featured_order: 100 }, { slug: "emprendedores", featured_order: 110 },
    ]);
    await db.exec("UPDATE categories SET featured_order = 1 WHERE slug = 'kioscos'");
    await expect(db.exec("UPDATE categories SET featured_order = -1 WHERE slug = 'kioscos'")).rejects.toThrow();
  } finally { await db.close(); }
});
