import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { badRequest, errorResponses, errorResponseSchema, notFound, serviceUnavailable } from "../../lib/errors";
import { authOf, requireAuth } from "../identity/auth-plugin";
import { productSchema } from "../menu/routes";
import { setProductImage } from "../menu/service";
import { getMerchantAccess } from "../merchants/service";
import { looksLikeBarcode, type MasterCatalog, MasterCatalogError } from "./client";

const masterItemSchema = z.object({
  gtin14: z.string(),
  barcode: z.string().describe("Código del envase (EAN-13 o EAN-8): el que se guarda en el producto"),
  name: z.string(),
  brand: z.string().nullable(),
  presentation: z.string().nullable().describe("«1,75 L», «6 × 500 g»"),
  category: z.object({ code: z.string(), name: z.string() }).nullable(),
  imageUrl: z
    .string()
    .nullable()
    .describe("Foto sugerida, en el servidor de la cadena: solo para mostrar en el panel. Para usarla, `PUT …/image/from-catalog`"),
});

const merchantParams = z.object({ merchantId: z.uuid() });
const productParams = merchantParams.extend({ productId: z.uuid() });
const security = [{ bearerAuth: [] }];
const responses = { ...errorResponses, 503: errorResponseSchema };

const SEARCH_LIMIT = 20;

/** Catálogo maestro (ADR 0042). Sin `catalog` configurado, las rutas responden 503. */
export const masterCatalogRoutes: FastifyPluginAsyncZod<{ db: Db; catalog: MasterCatalog | null }> = async (app, { db, catalog }) => {
  const requireCatalog = (): MasterCatalog => {
    if (!catalog) throw serviceUnavailable("El catálogo de productos no está disponible", { reason: "NOT_CONFIGURED" });
    return catalog;
  };
  const upstream = <T>(p: Promise<T>): Promise<T> =>
    p.catch((err: unknown) => {
      if (err instanceof MasterCatalogError) {
        app.log.warn({ err }, "catálogo maestro");
        throw serviceUnavailable("El catálogo de productos no respondió. Probá de nuevo en un rato.");
      }
      throw err;
    });

  app.get(
    "/merchants/:merchantId/master-catalog/search",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Buscar en el catálogo de productos (por nombre o código de barras)",
        description: `Con 8 a 14 dígitos busca el código exacto; si no, por texto (hasta ${SEARCH_LIMIT}). Lo puede usar cualquier miembro del comercio.`,
        security,
        params: merchantParams,
        querystring: z.object({ q: z.string().trim().min(2).max(100) }),
        response: { 200: z.object({ items: z.array(masterItemSchema) }), ...responses },
      },
    },
    async (request) => {
      const source = requireCatalog();
      await getMerchantAccess(db, request.params.merchantId, authOf(request).userId);
      const q = request.query.q;
      if (looksLikeBarcode(q)) {
        const item = await upstream(source.byCode(q));
        return { items: item ? [item] : [] };
      }
      return { items: await upstream(source.search(q, SEARCH_LIMIT)) };
    },
  );

  app.put(
    "/merchants/:merchantId/menu/products/:productId/image/from-catalog",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Usar la foto del catálogo para el producto",
        description:
          "Busca la ficha por código, baja su foto y la guarda como si la hubiera subido el comercio (ADR 0017/0042). " +
          "404 si la ficha no existe, 400 (`NO_IMAGE`) si no tiene foto; 503 si el catálogo o la foto no responden.",
        security,
        params: productParams,
        body: z.object({ barcode: z.string().trim().regex(/^\d{8,14}$/, "Código de 8 a 14 dígitos") }),
        response: { 200: productSchema, ...responses },
      },
    },
    async (request) => {
      const { merchantId, productId } = request.params;
      const userId = authOf(request).userId;
      const source = requireCatalog();
      // Permiso antes de bajar nada (setProductImage lo vuelve a validar al guardar).
      await getMerchantAccess(db, merchantId, userId, { owner: true });
      const item = await upstream(source.byCode(request.body.barcode));
      if (!item) throw notFound("Producto del catálogo");
      if (!item.imageUrl) throw badRequest("Ese producto del catálogo no tiene foto", { reason: "NO_IMAGE" });
      const bytes = await upstream(source.fetchImage(item.imageUrl));
      return setProductImage(db, merchantId, productId, bytes, { userId, requestId: request.id });
    },
  );
};
