import { MAX_RATING_COMMENT } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import {
  getMyCourierRatings,
  listRatingCommentsForAdmin,
  listMerchantRatings,
  moderateRatingComment,
  rateCourierByCustomer,
  rateCourierByMerchant,
  rateOrder,
  ratePickupByCourier,
} from "./service";

const security = [{ bearerAuth: [] }];

/** Promedio público de un comercio (solo con el mínimo de calificaciones, ADR 0031). */
export const publicRatingSchema = z
  .object({ average: z.number().describe("Un decimal, p. ej. 4.6"), count: z.number().int() })
  .nullable()
  .describe("null mientras tenga menos de 5 calificaciones");

const summarySchema = z.object({
  average: z.number(),
  count: z.number().int(),
  distribution: z.array(z.number().int()).length(5).describe("Cuántas de 1 a 5 estrellas"),
});

/** Calificaciones sin datos de quién calificó (ADR 0044): promedio y comentarios recién con 5 o más. */
const anonymousRatingsSchema = z.object({
  count: z.number().int(),
  summary: summarySchema.nullable().describe("null con menos de 5: con pocas se sabría quién calificó"),
  comments: z.array(z.object({ stars: z.number().int(), comment: z.string(), createdAt: z.string() })),
});

const ratingBody = z.object({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().max(MAX_RATING_COMMENT).nullable().optional(),
});
const deliveryRatingResponse = z.object({ deliveryId: z.uuid(), stars: z.number().int(), createdAt: z.string() });
const deliveryRatingErrors =
  "409 DELIVERY_NOT_COMPLETED, RATING_EXISTS o RATING_WINDOW_CLOSED (14 días). Una sola vez (ADR 0044).";
const ratingCommentSchema = z.object({
  id: z.uuid(),
  type: z.enum(["MERCHANT", "DELIVERY"]),
  context: z.string(),
  targetName: z.string(),
  stars: z.number().int(),
  comment: z.string(),
  createdAt: z.string(),
  hiddenAt: z.string().nullable(),
  moderationReason: z.string().nullable(),
});
const actorOf = (request: Parameters<typeof authOf>[0]) => ({ userId: authOf(request).userId, requestId: request.id });

export const ratingRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get(
    "/admin/rating-comments",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ratings"],
        summary: "Comentarios para moderar",
        security,
        querystring: z.object({ visibility: z.enum(["VISIBLE", "HIDDEN", "ALL"]).default("VISIBLE") }),
        response: { 200: z.array(ratingCommentSchema), ...errorResponses },
      },
    },
    (request) => listRatingCommentsForAdmin(db, request.query.visibility),
  );

  app.patch(
    "/admin/rating-comments/:type/:ratingId",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ratings"],
        summary: "Ocultar o restaurar un comentario",
        description: "Ocultar solo retira el texto de las vistas del comercio y del repartidor; las estrellas siguen contando para el promedio.",
        security,
        params: z.object({ type: z.enum(["MERCHANT", "DELIVERY"]), ratingId: z.uuid() }),
        body: z.object({ visible: z.boolean(), reason: z.string().trim().min(10).max(500).nullable().optional() }).superRefine((body, ctx) => {
          if (!body.visible && !body.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Indicá un motivo de al menos 10 caracteres." });
        }),
        response: {
          200: z.object({ id: z.uuid(), type: z.enum(["MERCHANT", "DELIVERY"]), visible: z.boolean(), hiddenAt: z.string().nullable(), moderationReason: z.string().nullable() }),
          ...errorResponses,
        },
      },
    },
    (request) => moderateRatingComment(db, request.params.type, request.params.ratingId, request.body.visible, request.body.reason ?? null, actorOf(request)),
  );

  app.post(
    "/customer/orders/:orderId/rating",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ratings"],
        summary: "Calificar el comercio de un pedido",
        description:
          "Solo quien hizo el pedido, una vez, con el pedido entregado o retirado y dentro de los 14 días (ADR 0031). " +
          "409 ORDER_NOT_COMPLETED, RATING_EXISTS o RATING_WINDOW_CLOSED. El comentario lo ven el comercio y Pedilo.",
        security,
        params: z.object({ orderId: z.uuid() }),
        body: z.object({
          stars: z.number().int().min(1).max(5),
          comment: z.string().trim().max(MAX_RATING_COMMENT).nullable().optional(),
        }),
        response: {
          201: z.object({ orderId: z.uuid(), stars: z.number().int(), createdAt: z.string() }),
          ...errorResponses,
        },
      },
    },
    async (request, reply) => reply.code(201).send(await rateOrder(db, request.params.orderId, authOf(request).userId, request.body)),
  );

  app.post(
    "/customer/orders/:orderId/courier-rating",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ratings"],
        summary: "Calificar al repartidor de un pedido",
        description:
          "Solo quien hizo el pedido, con el pedido entregado por un repartidor de Pedilo. " +
          "409 ORDER_NOT_COMPLETED o NO_COURIER, además de " +
          deliveryRatingErrors +
          " El comentario lo ve solo Pedilo.",
        security,
        params: z.object({ orderId: z.uuid() }),
        body: ratingBody,
        response: { 201: deliveryRatingResponse, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await rateCourierByCustomer(db, request.params.orderId, authOf(request).userId, request.body)),
  );

  app.post(
    "/merchants/:merchantId/deliveries/:deliveryId/courier-rating",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ratings"],
        summary: "Calificar al repartidor de un reparto del comercio",
        description: "Con el reparto entregado o fallido. " + deliveryRatingErrors + " El comentario lo ve solo Pedilo.",
        security,
        params: z.object({ merchantId: z.uuid(), deliveryId: z.uuid() }),
        body: ratingBody,
        response: { 201: deliveryRatingResponse, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await rateCourierByMerchant(db, request.params.merchantId, request.params.deliveryId, authOf(request).userId, request.body)),
  );

  app.post(
    "/courier/deliveries/:deliveryId/pickup-rating",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ratings"],
        summary: "Calificar el retiro en el comercio",
        description:
          "El repartidor del reparto, desde que lo retiró. " +
          deliveryRatingErrors +
          " El comercio ve el promedio y los comentarios sin saber quién calificó.",
        security,
        params: z.object({ deliveryId: z.uuid() }),
        body: ratingBody,
        response: { 201: deliveryRatingResponse, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await ratePickupByCourier(db, authOf(request).userId, request.params.deliveryId, request.body)),
  );

  app.get(
    "/courier/ratings",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ratings"],
        summary: "Cómo califican al repartidor clientes y comercios (sin saber quién)",
        security,
        response: { 200: anonymousRatingsSchema, ...errorResponses },
      },
    },
    (request) => getMyCourierRatings(db, authOf(request).userId),
  );

  app.get(
    "/merchants/:merchantId/ratings",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ratings"],
        summary: "Calificaciones del comercio: resumen y las últimas con comentarios",
        security,
        params: z.object({ merchantId: z.uuid() }),
        response: {
          200: z.object({
            summary: z
              .object({
                average: z.number(),
                count: z.number().int(),
                distribution: z.array(z.number().int()).length(5).describe("Cuántas de 1 a 5 estrellas"),
              })
              .nullable(),
            public: z.boolean().describe("Ya se muestra en la app (5 calificaciones o más)"),
            recent: z.array(
              z.object({ id: z.uuid(), orderCode: z.string(), stars: z.number().int(), comment: z.string().nullable(), createdAt: z.string() }),
            ),
            pickup: anonymousRatingsSchema.describe("El retiro, calificado por los repartidores (ADR 0044)"),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => listMerchantRatings(db, request.params.merchantId, authOf(request).userId),
  );
};
