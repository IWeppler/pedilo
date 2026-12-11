-- Sin el rubro «Electrónica»: deja de mostrarse en el inicio de la app y en los paneles. Se desactiva
-- en vez de borrarse, por si algún comercio lo usa; el admin lo puede volver a activar. Lo mismo
-- con el grupo de categorías de producto «Electrónica» y sus categorías.
UPDATE "categories" SET "active" = false, "featured_order" = NULL
WHERE "kind" = 'MERCHANT' AND "slug" = 'electronica';--> statement-breakpoint
UPDATE "categories" SET "active" = false
WHERE "kind" = 'PRODUCT' AND (
  "slug" = 'electronica-productos'
  OR "parent_id" IN (SELECT "id" FROM "categories" WHERE "kind" = 'PRODUCT' AND "slug" = 'electronica-productos')
);
