import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAuth } from "../identity/auth-plugin";
import { addCustomerFavorite, listCustomerFavorites, removeCustomerFavorite } from "./service";

const security = [{ bearerAuth: [] }];

export const customerRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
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
