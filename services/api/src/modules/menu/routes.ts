import { MenuLimits } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { readUpload, uploadDescription } from "../../lib/uploads";
import { nameSchema, nonEmptyPatch } from "../../lib/schemas";
import { popularProductIds } from "../orders/service";
import { publicOfferSchema } from "../promotions/routes";
import { listPublicOffers } from "../promotions/service";
import { publicRatingSchema } from "../ratings/routes";
import { publicRatings } from "../ratings/service";
import { authOf, requireAuth } from "../identity/auth-plugin";
import {
  bulkUpdateProducts,
  createProduct,
  duplicateProduct,
  createSection,
  getMerchantMenu,
  getPublicMerchantMenu,
  IMPORT_MAX_ROWS,
  importProducts,
  replaceProduct,
  setProductAvailability,
  setProductImage,
  setProductPrice,
  updateSection,
} from "./service";

// ---------------------------------------------------------------------------
// Esquemas
// ---------------------------------------------------------------------------

const priceSchema = z.number().int().min(0).max(MenuLimits.MAX_PRICE_MINOR).describe("Centavos");

const sectionSchema = z.object({ id: z.uuid(), name: z.string(), sortOrder: z.number().int(), active: z.boolean() });

const variantSchema = z.object({ id: z.uuid(), name: z.string(), priceMinor: z.number().int(), available: z.boolean() });
const modifierSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  priceDeltaMinor: z.number().int(),
  maxQuantity: z.number().int(),
  available: z.boolean(),
});
const modifierGroupSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  minSelect: z.number().int(),
  maxSelect: z.number().int(),
  modifiers: z.array(modifierSchema),
});

const productFields = {
  id: z.uuid(),
  sectionId: z.uuid().nullable(),
  categoryId: z.uuid().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  priceMinor: z.number().int(),
  fromPriceMinor: z.number().int().describe("Precio desde: variante disponible más barata o precio del producto"),
  available: z.boolean().describe("false = pausado: se ve pero no se puede pedir"),
  ageRestricted: z.boolean().describe("Solo mayores de 18 (alcohol): aviso y confirmación al pedir (ADR 0037)"),
  imageUrl: z.string().nullable().describe("Foto (ADR 0017). Relativa a la API (`/media/...`) en modo local"),
  variants: z.array(variantSchema),
  modifierGroups: z.array(modifierGroupSchema),
  comboItems: z
    .array(z.object({ productId: z.uuid(), name: z.string(), quantity: z.number().int(), available: z.boolean() }))
    .describe("Combo (ADR 0046): productos que trae. Vacío = producto común. Si alguno no está disponible, el combo tampoco"),
};
export const productSchema = z.object({
  ...productFields,
  barcode: z.string().nullable().describe("Código de barras o código interno (ADR 0041); no se publica"),
  active: z.boolean().describe("false = archivado: no aparece en el menú público"),
  sortOrder: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const publicProductSchema = z.object(productFields);

const menuSchema = z.object({ sections: z.array(sectionSchema), products: z.array(productSchema) });

const publicMenuSchema = z.object({
  merchant: z.object({
    id: z.uuid(),
    slug: z.string(),
    displayName: z.string(),
    categoryId: z.uuid(),
    payment: z.object({ cash: z.boolean(), transfer: z.boolean(), card: z.boolean().describe("Tarjeta con Mercado Pago") }).describe("Medios de pago que acepta"),
    logoUrl: z.string().nullable(),
    coverUrl: z.string().nullable(),
    prepMinutes: z.number().int().nullable().describe("Minutos de preparación de un pedido típico, con la demora sumada (ADR 0029)"),
    paused: z.boolean().describe("Pausado por el comercio: no se puede pedir para ya (ADR 0056)"),
    delayMinutes: z.number().int().nullable().describe("Demora vigente en minutos (ya sumada); null = sin demora"),
    branches: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        cityId: z.uuid(),
        addressLine: z.string(),
        addressNotes: z.string().nullable(),
        lat: z.number().nullable().describe("Ubicación de la sucursal, si la cargó (centra el mapa del punto de entrega)"),
        lng: z.number().nullable(),
        acceptsPickup: z.boolean(),
        acceptsDelivery: z.boolean(),
        timezone: z.string(),
        hours: z.array(z.object({ weekday: z.number().int(), opensAt: z.string(), closesAt: z.string() })),
        openNow: z.boolean().describe("Abierta ahora según su horario, sus cierres y su zona horaria"),
        closedToday: z.object({ reason: z.string(), endsOn: z.string() }).nullable().describe("Cerrada hoy por feriado o vacaciones"),
        closures: z.array(z.object({ startsOn: z.string(), endsOn: z.string(), reason: z.string() })),
        scheduling: z
          .object({
            enabled: z.boolean(),
            scheduledOnly: z.boolean().describe("No acepta pedidos inmediatos; el cliente debe elegir una franja"),
            leadMinutes: z.number().int(),
            maxDays: z.number().int(),
            slotCapacity: z.number().int().nullable(),
          })
          .describe("Pedidos programados; las franjas libres salen de GET /public/merchants/{slug}/branches/{branchId}/slots"),
        zones: z.array(
          z.object({
            id: z.uuid(),
            name: z.string(),
            description: z.string().nullable(),
            feeMinor: z.number().int(),
            minOrderMinor: z.number().int(),
            maxDistanceM: z.number().int().nullable().describe("Radio en metros desde la sucursal; null = sin radio (ADR 0037)"),
          }),
        ),
      }),
    ),
  }),
  sections: z.array(
    z.object({
      id: z.uuid().nullable().describe("null = productos sin sección («Otros»)"),
      name: z.string(),
      products: z.array(publicProductSchema),
    }),
  ),
});

const itemName = z.string().trim().min(1).max(80);

/** EAN/UPC o un código interno del comercio: letras, números y guiones. */
const barcodeSchema = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(/^[0-9A-Za-z-]+$/, "Solo letras, números y guiones");

const productBody = z.object({
  name: nameSchema,
  description: z.string().trim().max(500).nullable().optional(),
  sectionId: z.uuid().nullable().optional(),
  categoryId: z.uuid().nullable().optional().describe("Categoría global de producto (opcional)"),
  priceMinor: priceSchema.describe("Precio si no tiene variantes; con variantes manda el de la variante"),
  available: z.boolean().optional(),
  ageRestricted: z.boolean().optional().describe("Solo mayores de 18 (alcohol)"),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  barcode: barcodeSchema.nullable().optional().describe("Sin el campo se conserva; null lo borra"),
  variants: z
    .array(z.object({ id: z.uuid().optional(), name: itemName, priceMinor: priceSchema, available: z.boolean().optional() }))
    .max(MenuLimits.MAX_VARIANTS),
  modifierGroups: z
    .array(
      z.object({
        id: z.uuid().optional(),
        name: itemName,
        minSelect: z.number().int().min(0).max(50),
        maxSelect: z.number().int().min(1).max(50),
        modifiers: z
          .array(
            z.object({
              id: z.uuid().optional(),
              name: itemName,
              priceDeltaMinor: priceSchema,
              maxQuantity: z.number().int().min(1).max(MenuLimits.MAX_OPTION_QUANTITY).optional(),
              available: z.boolean().optional(),
            }),
          )
          .max(MenuLimits.MAX_MODIFIERS_PER_GROUP),
      }),
    )
    .max(MenuLimits.MAX_GROUPS),
  comboItems: z
    .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(20) }))
    .max(10)
    .optional()
    .describe("Combo (ADR 0046): productos del mismo comercio que trae. Omitido = no cambia; vacío = deja de ser combo"),
});

const sectionBody = z.object({
  name: nameSchema,
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  active: z.boolean().optional(),
});

const bulkBody = z.object({
  productIds: z.array(z.uuid()).min(1).max(1000),
  action: z
    .enum(["pause", "resume", "archive", "restore", "move"])
    .describe("archive = «Eliminar» (se oculta del menú, se puede restaurar); move = cambiar de sección"),
  sectionId: z.uuid().nullable().optional().describe("Solo para move; null = sin sección"),
});

const importBody = z.object({
  dryRun: z.boolean().describe("true = solo el plan (vista previa), sin cambiar nada"),
  rows: z
    .array(
      z.object({
        name: z.string().max(500),
        priceMinor: z.number().int().nullable().describe("Centavos; null = no se pudo leer (la fila queda con error)"),
        barcode: z.string().max(100).nullable().optional(),
        section: z.string().max(200).nullable().optional().describe("Nombre de la sección; si no existe se crea"),
        description: z.string().max(2000).nullable().optional(),
      }),
    )
    .min(1)
    .max(IMPORT_MAX_ROWS),
});

const importResultSchema = z.object({
  dryRun: z.boolean(),
  summary: z.object({
    create: z.number().int(),
    update: z.number().int(),
    unchanged: z.number().int(),
    error: z.number().int(),
    newSections: z.array(z.string()).describe("Secciones que se crean"),
  }),
  rows: z.array(
    z.object({
      index: z.number().int().describe("Posición en `rows` (desde 0)"),
      action: z.enum(["create", "update", "unchanged", "error"]),
      productId: z.uuid().nullable(),
      restores: z.boolean().describe("Estaba eliminado y vuelve a la venta"),
      section: z.string().nullable(),
      problems: z.array(z.string()),
    }),
  ),
});

const merchantParams = z.object({ merchantId: z.uuid() });
const sectionParams = merchantParams.extend({ sectionId: z.uuid() });
const productParams = merchantParams.extend({ productId: z.uuid() });
const security = [{ bearerAuth: [] }];
const actorOf = (request: Parameters<typeof authOf>[0]) => ({ userId: authOf(request).userId, requestId: request.id });

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

export const menuRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get(
    "/public/merchants/:slug",
    {
      config: { cacheSeconds: 5 },
      schema: {
        tags: ["menu"],
        summary: "Comercio aprobado con sus sucursales y su menú (público)",
        description: "404 si el comercio no existe o no está aprobado.",
        params: z.object({ slug: z.string().min(1).max(100) }),
        response: {
          200: publicMenuSchema.extend({
            offers: z.array(publicOfferSchema).describe("Ofertas vigentes (ADR 0030); los cupones no se publican"),
            rating: publicRatingSchema,
            popularProductIds: z
              .array(z.string().uuid())
              .describe("«Lo más pedido»: productos en más pedidos completados de los últimos 14 días, de más a menos (mínimo 3 pedidos cada uno)"),
          }),
          404: errorResponses[404],
        },
      },
    },
    async (request) => {
      const menu = await getPublicMerchantMenu(db, request.params.slug);
      const [offers, ratings, popular] = await Promise.all([
        listPublicOffers(db, menu.merchant.id),
        publicRatings(db, [menu.merchant.id]),
        popularProductIds(db, menu.merchant.id),
      ]);
      return { ...menu, offers, rating: ratings.get(menu.merchant.id) ?? null, popularProductIds: popular };
    },
  );

  app.get(
    "/merchants/:merchantId/menu",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Menú completo del comercio (incluye pausados y archivados)",
        security,
        params: merchantParams,
        response: { 200: menuSchema, ...errorResponses },
      },
    },
    (request) => getMerchantMenu(db, request.params.merchantId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/menu/sections",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Crear sección del menú",
        security,
        params: merchantParams,
        body: sectionBody,
        response: { 201: sectionSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await createSection(db, request.params.merchantId, request.body, actorOf(request))),
  );

  app.patch(
    "/merchants/:merchantId/menu/sections/:sectionId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Renombrar, reordenar u ocultar una sección",
        security,
        params: sectionParams,
        body: nonEmptyPatch(sectionBody.partial()),
        response: { 200: sectionSchema, ...errorResponses },
      },
    },
    (request) =>
      updateSection(db, request.params.merchantId, request.params.sectionId, request.body, actorOf(request)),
  );

  app.post(
    "/merchants/:merchantId/menu/products",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Crear producto con variantes y modificadores",
        description: "Si las reglas no se cumplen responde 400 con `details.problems` (ver @pedilo/domain validateMenuProduct).",
        security,
        params: merchantParams,
        body: productBody,
        response: { 201: productSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await createProduct(db, request.params.merchantId, request.body, actorOf(request))),
  );

  app.put(
    "/merchants/:merchantId/menu/products/:productId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Reemplazar un producto completo",
        description:
          "Variantes, grupos y opciones con `id` se actualizan; sin `id` se crean; los que no se envían se borran.",
        security,
        params: productParams,
        body: productBody,
        response: { 200: productSchema, ...errorResponses },
      },
    },
    (request) =>
      replaceProduct(db, request.params.merchantId, request.params.productId, request.body, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/menu/products/:productId/image",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Subir o reemplazar la foto del producto",
        description: uploadDescription,
        consumes: ["multipart/form-data"],
        security,
        params: productParams,
        response: { 200: productSchema, ...errorResponses },
      },
    },
    async (request) =>
      setProductImage(db, request.params.merchantId, request.params.productId, await readUpload(request), actorOf(request)),
  );

  app.delete(
    "/merchants/:merchantId/menu/products/:productId/image",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Quitar la foto del producto",
        security,
        params: productParams,
        response: { 200: productSchema, ...errorResponses },
      },
    },
    (request) => setProductImage(db, request.params.merchantId, request.params.productId, null, actorOf(request)),
  );

  app.patch(
    "/merchants/:merchantId/menu/products/:productId/availability",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Pausar o reanudar un producto",
        security,
        params: productParams,
        body: z.object({ available: z.boolean() }),
        response: { 200: productSchema, ...errorResponses },
      },
    },
    (request) =>
      setProductAvailability(
        db,
        request.params.merchantId,
        request.params.productId,
        request.body.available,
        actorOf(request),
      ),
  );

  app.post(
    "/merchants/:merchantId/menu/products/bulk",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Acción masiva sobre productos (pausar, reanudar, eliminar, restaurar, mover de sección)",
        description: "Todo o nada: si algún id no es del comercio responde 404 y no cambia nada (ADR 0040).",
        security,
        params: merchantParams,
        body: bulkBody,
        response: { 200: z.object({ updated: z.number().int() }), ...errorResponses },
      },
    },
    (request) => {
      const { productIds, action, sectionId } = request.body;
      const input = action === "move" ? { action, sectionId: sectionId ?? null } : { action };
      return bulkUpdateProducts(db, request.params.merchantId, productIds, input, actorOf(request));
    },
  );

  app.patch(
    "/merchants/:merchantId/menu/products/:productId/price",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Cambiar el precio de un producto sin variantes",
        description: "400 si el producto tiene variantes (el precio va en cada variante).",
        security,
        params: productParams,
        body: z.object({ priceMinor: priceSchema }),
        response: { 200: productSchema, ...errorResponses },
      },
    },
    (request) =>
      setProductPrice(db, request.params.merchantId, request.params.productId, request.body.priceMinor, actorOf(request)),
  );

  app.post(
    "/merchants/:merchantId/menu/products/:productId/duplicate",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Duplicar un producto con sus variantes y opciones (sin la foto)",
        security,
        params: productParams,
        response: { 201: productSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await duplicateProduct(db, request.params.merchantId, request.params.productId, actorOf(request))),
  );

  app.post(
    "/merchants/:merchantId/menu/import",
    {
      onRequest: requireAuth,
      // Hasta 2000 filas de planilla.
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        tags: ["menu"],
        summary: "Importar productos desde una planilla (con vista previa)",
        description:
          "Cada fila se reconoce por código de barras y si no por nombre: existe → se actualiza (y si estaba eliminado vuelve); " +
          "no existe → se crea. Las secciones que faltan se crean. Las filas con error se saltean (ADR 0041).",
        security,
        params: merchantParams,
        body: importBody,
        response: { 200: importResultSchema, ...errorResponses },
      },
    },
    (request) =>
      importProducts(db, request.params.merchantId, request.body.rows, request.body.dryRun, actorOf(request)),
  );
};
