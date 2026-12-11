import { MerchantAlertTopic } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses, notFound } from "../../lib/errors";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { enqueueAdminTest, enqueueTest, getMutedTopics, setMutedTopics, subscribe, subscribeAdmin, unsubscribe, unsubscribeAdmin } from "./service";

const merchantParams = z.object({ merchantId: z.uuid() });
const security = [{ bearerAuth: [] }];
const endpointSchema = z.url().max(1000).refine((u) => u.startsWith("https://"), "El endpoint debe ser https");

export const notificationRoutes: FastifyPluginAsyncZod<{ db: Db; vapidPublicKey: string | null }> = async (app, { db, vapidPublicKey }) => {
  app.get(
    "/push/public-key",
    {
      schema: {
        tags: ["notifications"],
        summary: "Clave pública VAPID para suscribirse a Web Push",
        description: "`publicKey: null` si el servidor no tiene Web Push configurado.",
        response: { 200: z.object({ publicKey: z.string().nullable() }) },
      },
    },
    () => ({ publicKey: vapidPublicKey }),
  );

  app.post(
    "/merchants/:merchantId/push-subscriptions",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["notifications"],
        summary: "Registrar este navegador para recibir avisos de pedidos",
        description: "Idempotente por endpoint: volver a registrarlo actualiza las claves.",
        security,
        params: merchantParams,
        body: z.object({ endpoint: endpointSchema, keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }) }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await subscribe(db, request.params.merchantId, authOf(request).userId, request.body, request.headers["user-agent"]?.slice(0, 300) ?? null);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/merchants/:merchantId/push-subscriptions/remove",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["notifications"],
        summary: "Dejar de recibir avisos en este navegador",
        security,
        params: merchantParams,
        body: z.object({ endpoint: endpointSchema }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await unsubscribe(db, request.params.merchantId, authOf(request).userId, request.body.endpoint);
      return reply.code(204).send(null);
    },
  );

  const topicSchema = z.enum(Object.values(MerchantAlertTopic) as [MerchantAlertTopic, ...MerchantAlertTopic[]]);
  const preferencesSchema = z.object({ mutedTopics: z.array(topicSchema).max(10).describe("Temas que este dispositivo no recibe") });

  app.get(
    "/merchants/:merchantId/push-subscriptions/preferences",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["notifications"],
        summary: "Qué avisos recibe este dispositivo",
        description: "Por endpoint (ADR 0070). 404 si el dispositivo no está registrado en el comercio.",
        security,
        params: merchantParams,
        querystring: z.object({ endpoint: endpointSchema }),
        response: { 200: preferencesSchema, ...errorResponses },
      },
    },
    async (request) => {
      const muted = await getMutedTopics(db, request.params.merchantId, authOf(request).userId, request.query.endpoint);
      if (!muted) throw notFound("Dispositivo");
      return { mutedTopics: muted };
    },
  );

  app.put(
    "/merchants/:merchantId/push-subscriptions/preferences",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["notifications"],
        summary: "Elegir qué avisos recibe este dispositivo",
        description: "Los temas apagados no le llegan; el aviso de prueba llega siempre (ADR 0070).",
        security,
        params: merchantParams,
        body: preferencesSchema.extend({ endpoint: endpointSchema }),
        response: { 200: preferencesSchema, ...errorResponses },
      },
    },
    async (request) => {
      const { endpoint, mutedTopics } = request.body;
      if (!(await setMutedTopics(db, request.params.merchantId, authOf(request).userId, endpoint, mutedTopics))) throw notFound("Dispositivo");
      return { mutedTopics: [...new Set(mutedTopics)] };
    },
  );

  app.post(
    "/merchants/:merchantId/push-subscriptions/test",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["notifications"],
        summary: "Mandar un aviso de prueba a los dispositivos del comercio",
        security,
        params: merchantParams,
        response: { 202: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await enqueueTest(db, request.params.merchantId, authOf(request).userId);
      return reply.code(202).send(null);
    },
  );

  // --- Alertas del admin (ADR 0060) ---

  app.post(
    "/admin/push-subscriptions",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["notifications"],
        summary: "Registrar este navegador para recibir las alertas del admin",
        description: "Pedidos que el comercio no vio en 3 minutos. Idempotente por endpoint.",
        security,
        body: z.object({ endpoint: endpointSchema, keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }) }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await subscribeAdmin(db, authOf(request).userId, request.body, request.headers["user-agent"]?.slice(0, 300) ?? null);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/admin/push-subscriptions/remove",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["notifications"],
        summary: "Dejar de recibir las alertas del admin en este navegador",
        security,
        body: z.object({ endpoint: endpointSchema }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await unsubscribeAdmin(db, request.body.endpoint);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/admin/push-subscriptions/test",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["notifications"],
        summary: "Mandar un aviso de prueba a los navegadores del admin",
        security,
        response: { 202: z.null(), ...errorResponses },
      },
    },
    async (_request, reply) => {
      await enqueueAdminTest(db);
      return reply.code(202).send(null);
    },
  );
};
