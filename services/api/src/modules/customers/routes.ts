import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { contactSchema } from "../interest/routes";
import { CUSTOMER_SEGMENTS, listCustomerDirectory } from "./directory";
import { addCustomerFavorite, listCustomerFavorites, removeCustomerFavorite } from "./service";

const security = [{ bearerAuth: [] }];

export const customerRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get(
    "/admin/customer-directory",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["customers"],
        summary: "Clientes con cuenta, con sus pedidos, y los anotados en la web",
        description: "Los que más piden primero. El resumen cuenta a todos, sin los filtros.",
        security,
        querystring: z.object({
          q: z.string().trim().max(80).optional().describe("Nombre, celular o email"),
          segment: z.enum(CUSTOMER_SEGMENTS).optional().describe("Según sus pedidos completados: 0, 1, 2 a 4 (FEW) o 5 y más (MANY). WEB = anotado, sin cuenta"),
          active: z.stringbool().optional().describe("true: pidió en los últimos 30 días. false: pidió, pero antes"),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
        }),
        response: {
          200: z.object({
            summary: z.object({
              registered: z.number().int(),
              signedUp: z.number().int().describe("Anotados en la web que todavía no tienen cuenta"),
              active: z.number().int().describe("Pidieron en los últimos 30 días"),
              repeat: z.number().int().describe("Hicieron dos pedidos o más"),
              withoutOrders: z.number().int(),
            }),
            total: z.number().int(),
            page: z.number().int(),
            pageSize: z.number().int(),
            items: z.array(
              z.object({
                userId: z.uuid().nullable().describe("null = todavía no tiene cuenta"),
                contact: contactSchema.nullable(),
                name: z.string(),
                phone: z.string().nullable().describe("E.164. null = no es un celular válido"),
                contactPhone: z.string().describe("Como lo escribió"),
                email: z.string().nullable(),
                segment: z.enum(CUSTOMER_SEGMENTS),
                orders: z.number().int(),
                lastOrderAt: z.string().nullable(),
                active: z.boolean(),
                since: z.string(),
              }),
            ),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => listCustomerDirectory(db, request.query),
  );

  app.get(
    "/customer/favorites",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["customers"],
        summary: "Mis comercios favoritos",
        security,
        response: { 200: z.object({ merchantIds: z.array(z.uuid()) }), ...errorResponses },
      },
    },
    (request) => listCustomerFavorites(db, authOf(request).userId),
  );

  app.put(
    "/customer/favorites/:merchantId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["customers"],
        summary: "Guardar un comercio en favoritos",
        description: "Idempotente; solo se pueden guardar comercios aprobados.",
        security,
        params: z.object({ merchantId: z.uuid() }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await addCustomerFavorite(db, authOf(request).userId, request.params.merchantId);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/customer/favorites/:merchantId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["customers"],
        summary: "Quitar un comercio de favoritos",
        security,
        params: z.object({ merchantId: z.uuid() }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await removeCustomerFavorite(db, authOf(request).userId, request.params.merchantId);
      return reply.code(204).send(null);
    },
  );
};
