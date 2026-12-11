ALTER TABLE "merchants" ADD COLUMN "homemade" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Categorías nuevas (ADR 0073). Solo en bases con el catálogo ya cargado (el seed): una base vacía
-- (tests) no se toca, y el seed nuevo ya trae esta estructura.
DO $$
DECLARE
  comidas uuid;
  dulces uuid;
  bebidas uuid;
  super uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM categories WHERE kind = 'MERCHANT' AND slug = 'gastronomia') THEN
    RETURN;
  END IF;

  -- Tipos de local: los 7 del inicio, en orden.
  UPDATE categories SET name = 'Comida', featured_order = 10, sort_order = 10 WHERE kind = 'MERCHANT' AND slug = 'gastronomia';
  INSERT INTO categories (kind, name, slug, commission_category, sort_order, featured_order) VALUES
    ('MERCHANT', 'Heladerías', 'heladerias', 'GASTRONOMY', 20, 20),
    ('MERCHANT', 'Panadería y pastelería', 'panaderias', 'GASTRONOMY', 30, 30),
    ('MERCHANT', 'Bebidas', 'bebidas', 'KIOSK', 50, 50),
    ('MERCHANT', 'Farmacias', 'farmacias', 'SUPERMARKET', 70, 70)
  ON CONFLICT (kind, slug) DO UPDATE SET featured_order = EXCLUDED.featured_order, active = true;
  UPDATE categories SET name = 'Kiosco', featured_order = 40, sort_order = 40 WHERE kind = 'MERCHANT' AND slug = 'kioscos';
  UPDATE categories SET name = 'Súper y almacén', featured_order = 60, sort_order = 60 WHERE kind = 'MERCHANT' AND slug = 'supermercados';
  -- Emprendedores deja de ser un tipo de local del inicio: pasa a ser el sello «Hecho en casa».
  UPDATE categories SET featured_order = NULL, sort_order = 90 WHERE kind = 'MERCHANT' AND slug = 'emprendedores';
  UPDATE merchants SET homemade = true WHERE category_id IN (SELECT id FROM categories WHERE kind = 'MERCHANT' AND slug = 'emprendedores');

  -- Las categorías de producto ya no van en el inicio: sirven para filtrar dentro de cada local.
  UPDATE categories SET featured_order = NULL WHERE kind = 'PRODUCT';

  SELECT id INTO comidas FROM categories WHERE kind = 'PRODUCT' AND slug = 'comidas';
  SELECT id INTO dulces FROM categories WHERE kind = 'PRODUCT' AND slug = 'dulces-y-cafeteria';
  SELECT id INTO bebidas FROM categories WHERE kind = 'PRODUCT' AND slug = 'bebidas';
  SELECT id INTO super FROM categories WHERE kind = 'PRODUCT' AND slug = 'almacen-y-supermercado';

  -- Comida
  INSERT INTO categories (kind, name, slug, parent_id, sort_order) VALUES ('PRODUCT', 'Viandas', 'viandas', comidas, 125)
  ON CONFLICT (kind, slug) DO NOTHING;

  -- Dulce y café
  UPDATE categories SET name = 'Dulce y café' WHERE id = dulces;
  UPDATE categories SET name = 'Helados', sort_order = 10 WHERE kind = 'PRODUCT' AND slug = 'helados';
  UPDATE categories SET name = 'Tortas y postres', sort_order = 20 WHERE kind = 'PRODUCT' AND slug = 'pasteleria';
  UPDATE categories SET active = false WHERE kind = 'PRODUCT' AND slug = 'postres'
    AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = categories.id);
  UPDATE categories SET name = 'Facturas y medialunas', sort_order = 30 WHERE kind = 'PRODUCT' AND slug = 'panaderia';
  UPDATE categories SET sort_order = 80 WHERE kind = 'PRODUCT' AND slug = 'cafeteria';
  INSERT INTO categories (kind, name, slug, parent_id, sort_order) VALUES
    ('PRODUCT', 'Pan', 'pan', dulces, 40),
    ('PRODUCT', 'Alfajores y budines', 'alfajores-y-budines', dulces, 50),
    ('PRODUCT', 'Box dulces', 'box-dulces', dulces, 60)
  ON CONFLICT (kind, slug) DO NOTHING;

  -- Bebidas
  INSERT INTO categories (kind, name, slug, parent_id, sort_order) VALUES ('PRODUCT', 'Hielo', 'hielo', bebidas, 70)
  ON CONFLICT (kind, slug) DO NOTHING;

  -- Kiosco
  UPDATE categories SET name = 'Golosinas y chocolates' WHERE kind = 'PRODUCT' AND slug = 'golosinas';

  -- Súper
  UPDATE categories SET name = 'Súper' WHERE id = super;
  UPDATE categories SET name = 'Verdulería' WHERE kind = 'PRODUCT' AND slug = 'frutas-y-verduras';
  UPDATE categories SET name = 'Carnicería' WHERE kind = 'PRODUCT' AND slug = 'carnes';
  UPDATE categories SET name = 'Fiambrería y lácteos' WHERE kind = 'PRODUCT' AND slug = 'lacteos-y-fiambres';

  -- Emprendimientos que no son comida: afuera por ahora (sin productos, se pueden volver a activar).
  UPDATE categories SET active = false
  WHERE kind = 'PRODUCT'
    AND (slug = 'emprendimientos' OR parent_id = (SELECT id FROM categories WHERE kind = 'PRODUCT' AND slug = 'emprendimientos'))
    AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = categories.id);
END $$;
