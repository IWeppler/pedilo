ALTER TABLE "categories" DROP CONSTRAINT "categories_featured_check";--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_featured_check" CHECK ("categories"."featured_order" IS NULL OR "categories"."featured_order" >= 0);--> statement-breakpoint
-- Preserve the existing home: food types first, then all rubros except Gastronomía.
WITH existing_rubros AS (
  SELECT id, row_number() OVER (ORDER BY sort_order, name, id) AS position
  FROM categories WHERE kind = 'MERCHANT' AND slug <> 'gastronomia'
), last_food_type AS (
  SELECT coalesce(max(featured_order), 0) AS position FROM categories WHERE kind = 'PRODUCT'
)
UPDATE categories SET featured_order = (last_food_type.position + existing_rubros.position * 10)::integer
FROM existing_rubros, last_food_type WHERE categories.id = existing_rubros.id;
