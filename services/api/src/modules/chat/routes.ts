import { CHAT_MAX_LENGTH, ChatThread } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { perAccount, perOrder } from "../../lib/rate-key";
import { authOf, requireAuth } from "../identity/auth-plugin";
import {
  getCourierChat,
  getCustomerChat,
  getMerchantChat,
  sendCourierMessage,
  sendCustomerMessage,
  sendMerchantMessage,
} from "./service";

const threadSchema = z.enum([ChatThread.MERCHANT, ChatThread.COURIER]);
const chatSchema = z.object({
  thread: threadSchema,
  open: z.boolean().describe("Se puede escribir; cerrada = el pedido (o el envío) terminó y queda para leer"),
  counterpart: z.string().describe("Con quién se habla: el comercio o el primer nombre del repartidor o del cliente"),
  orderCode: z.string(),
  messages: z.array(
    z.object({
      id: z.uuid(),
      from: z.enum(["CUSTOMER", "MERCHANT", "COURIER"]),
      mine: z.boolean(),
      body: z.string(),
      hidden: z.boolean().describe("Se ocultó un teléfono, un mail o un link"),
      createdAt: z.string(),
    }),
  ),
});
const messageBody = z.object({ body: z.string().trim().min(1).max(CHAT_MAX_LENGTH) });
const tokenHeaders = z.object({ "x-order-token": z.string().min(10).max(200) });
const security = [{ bearerAuth: [] }];
const description =
  "Chat del pedido (ADR 0058). Leer marca la conversación como leída. Los teléfonos, mails y links se reemplazan por «[dato oculto]». " +
  "Escribir con la conversación cerrada: 409 CHAT_CLOSED.";
// Escribir es barato pero no gratis: alcanza para charlar, no para inundar.
const sendLimit = { max: 20, timeWindow: "1 minute", keyGenerator: perAccount };
const customerSendLimit = { ...sendLimit, keyGenerator: perOrder };

export const chatRoutes: FastifyPluginAsyncZod<{ db: Db; orderTokenSecret: string }> = async (app, { db, orderTokenSecret: secret }) => {
  const customerParams = z.object({ orderId: z.uuid(), thread: threadSchema });

  app.get(
    "/public/orders/:orderId/chat/:thread",
    {
      schema: { tags: ["chat"], summary: "Leer una conversación del pedido (cliente)", description, headers: tokenHeaders, params: customerParams, response: { 200: chatSchema, ...errorResponses } },
    },
    (request) => getCustomerChat(db, request.params.orderId, request.headers["x-order-token"], secret, request.params.thread),
  );

  app.post(
    "/public/orders/:orderId/chat/:thread",
    {
      config: { rateLimit: customerSendLimit },
      schema: {
        tags: ["chat"],
        summary: "Escribir en una conversación del pedido (cliente)",
        description,
        headers: tokenHeaders,
        params: customerParams,
        body: messageBody,
        response: { 200: chatSchema, ...errorResponses },
      },
    },
    (request) => sendCustomerMessage(db, request.params.orderId, request.headers["x-order-token"], secret, request.params.thread, request.body.body),
  );

  const merchantParams = z.object({ merchantId: z.uuid(), orderId: z.uuid() });

  app.get(
    "/merchants/:merchantId/orders/:orderId/chat",
    {
      onRequest: requireAuth,
      schema: { tags: ["chat"], summary: "Leer el chat con el cliente (comercio)", description, security, params: merchantParams, response: { 200: chatSchema, ...errorResponses } },
    },
    (request) => getMerchantChat(db, request.params.merchantId, request.params.orderId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/orders/:orderId/chat",
    {
      onRequest: requireAuth,
      config: { rateLimit: sendLimit },
      schema: {
        tags: ["chat"],
        summary: "Escribirle al cliente (comercio)",
        description,
        security,
        params: merchantParams,
        body: messageBody,
        response: { 200: chatSchema, ...errorResponses },
      },
    },
    (request) => sendMerchantMessage(db, request.params.merchantId, request.params.orderId, authOf(request).userId, request.body.body),
  );

  const deliveryParams = z.object({ deliveryId: z.uuid() });

  app.get(
    "/courier/deliveries/:deliveryId/chat",
    {
      onRequest: requireAuth,
      schema: { tags: ["chat"], summary: "Leer el chat con el cliente (repartidor)", description, security, params: deliveryParams, response: { 200: chatSchema, ...errorResponses } },
    },
    (request) => getCourierChat(db, request.params.deliveryId, authOf(request).userId),
  );

  app.post(
    "/courier/deliveries/:deliveryId/chat",
    {
      onRequest: requireAuth,
      config: { rateLimit: sendLimit },
      schema: {
        tags: ["chat"],
        summary: "Escribirle al cliente (repartidor)",
        description,
        security,
        params: deliveryParams,
        body: messageBody,
        response: { 200: chatSchema, ...errorResponses },
      },
    },
    (request) => sendCourierMessage(db, request.params.deliveryId, authOf(request).userId, request.body.body),
  );
};
