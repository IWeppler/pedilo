import { createHmac, timingSafeEqual } from "node:crypto";
import type { OutgoingHttpHeaders } from "node:http";

import type { FastifyReply, FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponseSchema, errorResponses, notFound, serviceUnavailable } from "../../lib/errors";
import type { LiveHub, LiveTopic } from "../../lib/live-events";
import { getMyCourier } from "../deliveries/service";
import { authOf, requireAuth } from "../identity/auth-plugin";
import { getMerchantAccess } from "../merchants/service";
import { assertTrackingToken } from "../orders/service";

/** Fly corta una conexión sin tráfico al minuto: un latido cada 25 s la mantiene. */
const HEARTBEAT_MS = 25_000;
/** Cada media hora se reconecta: así se vuelven a revisar los permisos. */
const MAX_LIFE_MS = 30 * 60_000;
/** El pase del tablero sirve solo para conectarse: dura poco. */
const TICKET_TTL_MS = 2 * 60_000;

/**
 * Abre el canal SSE y lo engancha a los temas. Los permisos ya se revisaron: a partir de acá solo
 * se mandan avisos de «algo cambió» (ADR 0059).
 */
function stream(request: FastifyRequest, reply: FastifyReply, hub: LiveHub, topics: LiveTopic[], open: Set<() => void>) {
  reply.hijack();
  const res = reply.raw;
  // CORS y helmet ya pusieron sus encabezados en la respuesta de Fastify.
  const inherited = Object.fromEntries(Object.entries(reply.getHeaders()).filter(([, v]) => v !== undefined)) as OutgoingHttpHeaders;
  res.writeHead(200, {
    ...inherited,
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const send = (name: string, data: unknown) => res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  res.write("retry: 3000\n\n");
  send("ready", { topics: topics.length });
  const unsubscribe = topics.map((topic) => hub.subscribe(topic, (event) => send(event.type, event)));
  const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
  const lifetime = setTimeout(() => res.end(), MAX_LIFE_MS);
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearTimeout(lifetime);
    for (const off of unsubscribe) off();
  };
  const end = () => res.end();
  open.add(end);
  request.raw.on("close", () => {
    open.delete(end);
    cleanup();
  });
  res.on("close", () => {
    open.delete(end);
    cleanup();
  });
}

const unavailable = () => serviceUnavailable("Las actualizaciones en vivo no están disponibles: la app sigue consultando sola");

// Pase del tablero: `merchantId.userId.vence` firmado. EventSource no manda encabezados, y el
// token de sesión no tiene que quedar en una URL (logs, historial).
const sign = (secret: string, payload: string) => createHmac("sha256", `live:${secret}`).update(payload).digest("base64url");

export function liveTicket(secret: string, merchantId: string, userId: string, now = Date.now()) {
  const expiresAt = now + TICKET_TTL_MS;
  const payload = `${merchantId}.${userId}.${expiresAt}`;
  return { ticket: `${payload}.${sign(secret, payload)}`, expiresAt: new Date(expiresAt).toISOString() };
}

function readTicket(secret: string, merchantId: string, ticket: string, now = Date.now()): string {
  const parts = ticket.split(".");
  if (parts.length !== 4) throw notFound("Pase");
  const [m, userId, exp, mac] = parts as [string, string, string, string];
  const expected = Buffer.from(sign(secret, `${m}.${userId}.${exp}`));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected) || m !== merchantId || Number(exp) < now) throw notFound("Pase");
  return userId;
}

export const liveRoutes: FastifyPluginAsyncZod<{ db: Db; hub: LiveHub | null; orderTokenSecret: string }> = async (
  app,
  { db, hub, orderTokenSecret: secret },
) => {
  // Al apagar la API se cierran las conexiones abiertas: las apps reconectan a otra máquina.
  const open = new Set<() => void>();
  app.addHook("preClose", async () => {
    for (const end of [...open]) end();
  });

  const description =
    "Server-Sent Events (ADR 0059). Manda `ready` al conectarse, un latido cada 25 s y eventos de «algo cambió» " +
    "(`orders`, `order`, `chat`, `deliveries`, `offers`): el cliente vuelve a pedir el dato a la API. " +
    "Se cierra sola cada 30 min (EventSource reconecta). 503 si el servidor no tiene el canal: seguir consultando.";

  app.get(
    "/public/orders/:orderId/live",
    {
      schema: {
        tags: ["live"],
        summary: "Seguimiento del pedido en vivo (cliente)",
        description: `${description} El token va en \`x-order-token\` o, desde un navegador, en \`?token=\`.`,
        params: z.object({ orderId: z.uuid() }),
        querystring: z.object({ token: z.string().max(200).optional() }),
        headers: z.object({ "x-order-token": z.string().max(200).optional() }),
        response: { 404: errorResponses[404], 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      const { orderId } = request.params;
      assertTrackingToken(secret, orderId, request.headers["x-order-token"] ?? request.query.token);
      if (!hub) throw unavailable();
      stream(request, reply, hub, [`order:${orderId}`], open);
    },
  );

  app.post(
    "/merchants/:merchantId/live/ticket",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["live"],
        summary: "Pase para conectarse al tablero en vivo (dura 2 min)",
        security: [{ bearerAuth: [] }],
        params: z.object({ merchantId: z.uuid() }),
        response: { 200: z.object({ ticket: z.string(), expiresAt: z.string() }), ...errorResponses },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      await getMerchantAccess(db, request.params.merchantId, userId);
      return liveTicket(secret, request.params.merchantId, userId);
    },
  );

  app.get(
    "/merchants/:merchantId/live",
    {
      schema: {
        tags: ["live"],
        summary: "Tablero del comercio en vivo",
        description: `${description} Con el pase de \`POST /merchants/{merchantId}/live/ticket\`.`,
        params: z.object({ merchantId: z.uuid() }),
        querystring: z.object({ ticket: z.string().max(300) }),
        response: { 404: errorResponses[404], 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      const { merchantId } = request.params;
      const userId = readTicket(secret, merchantId, request.query.ticket);
      // Si lo sacaron del comercio en estos dos minutos, no entra.
      await getMerchantAccess(db, merchantId, userId);
      if (!hub) throw unavailable();
      stream(request, reply, hub, [`merchant:${merchantId}`], open);
    },
  );

  app.get(
    "/courier/live",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["live"],
        summary: "Mis envíos, ofertas y chats en vivo (repartidor)",
        description,
        security: [{ bearerAuth: [] }],
        response: { 404: errorResponses[404], 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      const courier = await getMyCourier(db, authOf(request).userId);
      if (!hub) throw unavailable();
      stream(request, reply, hub, [`courier:${courier.id}`], open);
    },
  );
};
