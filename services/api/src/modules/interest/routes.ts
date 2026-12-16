import {
  AVAILABILITY_LABELS,
  INTEREST_AUDIENCES,
  INTEREST_CATEGORY_LABELS,
  MERCHANT_DELIVERY_LABELS,
  ORDER_FREQUENCY_LABELS,
  VEHICLE_LABELS,
  WEEKLY_ORDERS_LABELS,
  WOULD_USE_LABELS,
} from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAdmin } from "../identity/auth-plugin";
import { deleteInterest, interestReport, saveInterest } from "./service";

const security = [{ bearerAuth: [] }];
const keysOf = <K extends string>(labels: Record<K, string>) => z.enum(Object.keys(labels) as [K, ...K[]]);

const category = keysOf(INTEREST_CATEGORY_LABELS);
const customerAnswers = z.object({
  wouldUse: keysOf(WOULD_USE_LABELS),
  orderFrequency: keysOf(ORDER_FREQUENCY_LABELS),
  categories: z.array(category).max(10),
});
const merchantAnswers = z.object({
  businessName: z.string().trim().min(2).max(80),
  category,
  delivery: keysOf(MERCHANT_DELIVERY_LABELS),
  weeklyOrders: keysOf(WEEKLY_ORDERS_LABELS),
});
const courierAnswers = z.object({ vehicle: keysOf(VEHICLE_LABELS), availability: z.array(keysOf(AVAILABILITY_LABELS)).min(1).max(3) });

const common = {
  name: z.string().trim().min(2).max(80),
  contact: z.string().trim().min(1).max(254).describe("Celular argentino, o email si es un cliente"),
  city: z.string().trim().min(2).max(60),
  promoOptIn: z.boolean().describe("Acepta recibir novedades y promociones"),
  source: z.string().max(200).nullish().describe("De qué link o QR vino"),
  trap: z.string().max(200).optional().describe("Siempre vacío: lo llenan los bots"),
};

/** Formularios de la web (ADR 0085): sin cuenta, con límite por IP. El admin los lee y los elimina. */
export const interestRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.post(
    "/public/interest",
    {
      config: { rateLimit: { max: 20, timeWindow: "10 minutes" } },
      schema: {
        tags: ["interest"],
        summary: "Dejar los datos en la web",
        description: "La respuesta es siempre la misma: no dice si la persona ya estaba anotada. 400 INVALID_CONTACT.",
        body: z.discriminatedUnion("audience", [
          z.object({ audience: z.literal("CUSTOMER"), ...common, answers: customerAnswers }),
          z.object({ audience: z.literal("MERCHANT"), ...common, answers: merchantAnswers }),
          z.object({ audience: z.literal("COURIER"), ...common, answers: courierAnswers }),
        ]),
        response: { 201: z.object({ ok: z.literal(true) }), ...errorResponses },
      },
    },
    async (request, reply) => {
      await saveInterest(db, request.body);
      return reply.code(201).send({ ok: true as const });
    },
  );

  app.get(
    "/admin/interest",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Resumen y lista de los formularios de la web",
        security,
        querystring: z.object({ audience: z.enum(INTEREST_AUDIENCES).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1) }),
        response: {
          200: z.object({
            totals: z.object({ CUSTOMER: z.number().int(), MERCHANT: z.number().int(), COURIER: z.number().int() }),
            wouldUse: z.object({ YES: z.number().int(), MAYBE: z.number().int(), NO: z.number().int() }).describe("Solo clientes"),
            categories: z.array(z.object({ category, count: z.number().int() })).describe("Qué pedirían los clientes"),
            cities: z.array(z.object({ city: z.string(), count: z.number().int() })),
            sources: z.array(z.object({ source: z.string().nullable(), count: z.number().int() })),
            total: z.number().int().describe("Registros del filtro"),
            page: z.number().int(),
            pageSize: z.number().int(),
            items: z.array(
              z.object({
                id: z.uuid(),
                audience: z.enum(INTEREST_AUDIENCES),
                name: z.string(),
                phone: z.string().nullable(),
                email: z.string().nullable(),
                city: z.string(),
                source: z.string().nullable(),
                answers: z.union([customerAnswers, merchantAnswers, courierAnswers]),
                promoOptIn: z.boolean(),
                createdAt: z.string(),
              }),
            ),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => interestReport(db, request.query),
  );

  app.delete(
    "/admin/interest/:id",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Eliminar los datos de una persona",
        security,
        params: z.object({ id: z.uuid() }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await deleteInterest(db, request.params.id, { userId: authOf(request).userId, requestId: request.id });
      return reply.code(204).send(null);
    },
  );
};
