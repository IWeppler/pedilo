import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { badRequest, errorResponses, errorResponseSchema, serviceUnavailable } from "../../lib/errors";
import { MAX_UPLOAD_BYTES } from "../../lib/media";
import { authOf, requireAuth } from "../identity/auth-plugin";
import { getMerchantAccess } from "../merchants/service";
import { MAX_MENU_IMAGES, type PhotoImportContext, photoImportStatus, readMenuPhotos } from "./service";

const merchantParams = z.object({ merchantId: z.uuid() });
const security = [{ bearerAuth: [] }];

/** Todas las fotos del request. El tope por defecto de la app es un archivo: acá se amplía. */
async function readPhotos(request: FastifyRequest): Promise<Buffer[]> {
  if (!request.isMultipart()) throw badRequest("Mandá las fotos como multipart/form-data en el campo «file»", { field: "file" });
  const files: Buffer[] = [];
  try {
    for await (const file of request.files({ limits: { files: MAX_MENU_IMAGES, fileSize: MAX_UPLOAD_BYTES } })) files.push(await file.toBuffer());
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "FST_FILES_LIMIT") throw badRequest(`Se pueden subir hasta ${MAX_MENU_IMAGES} fotos`, { field: "file" });
    if (code === "FST_REQ_FILE_TOO_LARGE") throw badRequest(`Cada foto puede pesar hasta ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`, { field: "file" });
    throw badRequest("No se pudieron recibir las fotos. Probá de nuevo.", { field: "file" });
  }
  return files;
}

/** Carga del menú desde fotos de la carta (ADR 0075). Sin lector configurado, la lectura responde 503. */
export const menuPhotoRoutes: FastifyPluginAsyncZod<{ db: Db } & PhotoImportContext> = async (app, { db, reader, catalog, timeZone }) => {
  app.get(
    "/merchants/:merchantId/menu/photo-import",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "¿Se puede cargar el menú desde la carta? Y cuántas lecturas quedan hoy",
        security,
        params: merchantParams,
        response: {
          200: z.object({
            available: z.boolean(),
            readsPerDay: z.number().int(),
            readsLeft: z.number().int(),
            detailReads: z.number().int().describe("Lecturas que gasta «Leer con más detalle»"),
            maxImages: z.number().int(),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => photoImportStatus(db, { reader, catalog, timeZone }, request.params.merchantId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/menu/photo-import",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["menu"],
        summary: "Leer los productos de una carta desde fotos",
        description:
          `Body \`multipart/form-data\` con 1 a ${MAX_MENU_IMAGES} imágenes en el campo \`file\` (JPG, PNG o WebP). Devuelve filas para ` +
          "`POST …/menu/import`; no cambia el menú. Las fotos no se guardan. Gasta del cupo diario (429, `AI_DAILY_LIMIT`). " +
          "503 si el lector no está configurado o no pudo leerlas (ADR 0075).",
        security,
        params: merchantParams,
        querystring: z.object({ detail: z.enum(["true", "false"]).default("false").describe("Leer con un modelo mejor: gasta más cupo") }),
        response: {
          200: z.object({
            rows: z.array(
              z.object({
                name: z.string(),
                priceMinor: z.number().int().nullable().describe("Centavos; null = no se pudo leer"),
                section: z.string().nullable(),
                description: z.string().nullable(),
                review: z.string().nullable().describe("Por qué hay que revisarla a mano"),
                catalog: z
                  .object({ barcode: z.string(), name: z.string(), imageUrl: z.string().nullable() })
                  .nullable()
                  .describe("Ficha del catálogo maestro propuesta (ADR 0042)"),
              }),
            ),
            readsLeft: z.number().int(),
          }),
          ...errorResponses,
          503: errorResponseSchema,
        },
      },
    },
    async (request) => {
      const { merchantId } = request.params;
      const actor = { userId: authOf(request).userId, requestId: request.id };
      if (!reader) throw serviceUnavailable("La lectura de cartas no está disponible", { reason: "NOT_CONFIGURED" });
      // Permiso antes de recibir y procesar las fotos (se vuelve a validar al apartar el cupo).
      await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
      const logged = {
        read: (images: Buffer[], detail: boolean) =>
          reader.read(images, detail).catch((err: unknown) => {
            request.log.warn({ err }, "lectura de la carta");
            throw err;
          }),
      };
      const files = await readPhotos(request);
      return readMenuPhotos(db, { reader: logged, catalog, timeZone }, merchantId, files, request.query.detail === "true", actor);
    },
  );
};
