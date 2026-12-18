import { DaypartKey } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses, notFound } from "../../lib/errors";
import { readUpload } from "../../lib/uploads";
import { authOf, requireAdmin } from "../identity/auth-plugin";
import {
  cityMoment,
  createCampaign,
  deleteCampaign,
  getCampaign,
  getDayparts,
  listCampaigns,
  removeCampaignImage,
  saveDaypart,
  searchCampaignProducts,
  setCampaignImage,
  setCampaignPaused,
  trackCampaign,
  updateCampaign,
} from "./service";

const security = [{ bearerAuth: [] }];
const minute = z.number().int().min(0).max(1440);
const daypartKey = z.enum([DaypartKey.BREAKFAST, DaypartKey.LUNCH, DaypartKey.SNACK, DaypartKey.DINNER]);

const statsSchema = z.object({
  impressions: z.number().int().describe("Veces que se vio en el inicio"),
  clicks: z.number().int().describe("Toques en un producto o comercio de la campaña"),
  adds: z.number().int().describe("Productos agregados al carrito desde la campaña"),
  orders: z.number().int().describe("Pedidos completados que trajo (ADR 0050)"),
  newCustomers: z.number().int().describe("De esos, de clientes sin pedidos completados antes"),
  salesMinor: z.number().int().describe("Ventas (subtotal) de esos pedidos"),
  discountMinor: z.number().int().describe("Descuentos usados en esos pedidos"),
});

const campaignSchema = z.object({
  id: z.uuid(),
  cityId: z.uuid(),
  name: z.string(),
  title: z.string(),
  subtitle: z.string().nullable(),
  imageUrl: z.string().nullable(),
  startsAt: z.string(),
  endsAt: z.string(),
  dailyFromMinute: z.number().int().nullable(),
  dailyToMinute: z.number().int().nullable(),
  weekdays: z.array(z.number().int()),
  priority: z.number().int(),
  sponsorName: z.string().nullable(),
  productIds: z.array(z.uuid()),
  merchantIds: z.array(z.uuid()),
  foodTypeIds: z.array(z.uuid()),
  paused: z.boolean(),
  phase: z.enum(["SCHEDULED", "LIVE", "PAUSED", "ENDED"]),
  stats: statsSchema,
});

const campaignBody = z.object({
  cityId: z.uuid(),
  name: z.string().trim().min(2).max(80),
  title: z.string().trim().min(2).max(60).describe("Lo que ve el cliente: «Una noche para dos»"),
  subtitle: z.string().trim().max(120).nullish(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  dailyFromMinute: minute.nullish().describe("Franja diaria (hora de la ciudad), en minutos. Sin franja, todo el día"),
  dailyToMinute: minute.nullish(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional().describe("0 = domingo. Vacío, todos los días"),
  priority: z.number().int().min(0).max(100).optional(),
  sponsorName: z.string().trim().max(60).nullish(),
  productIds: z.array(z.uuid()).max(30).optional(),
  merchantIds: z.array(z.uuid()).max(50).optional(),
  foodTypeIds: z.array(z.uuid()).max(30).optional(),
  paused: z.boolean().optional(),
});

const productSchema = z.object({
  productId: z.uuid(),
  name: z.string(),
  imageUrl: z.string().nullable(),
  fromPriceMinor: z.number().int(),
  merchant: z.object({ slug: z.string(), name: z.string(), openNow: z.boolean() }),
});

const daypartSchema = z.object({
  key: daypartKey,
  name: z.string(),
  title: z.string(),
  fromMinute: z.number().int(),
  toMinute: z.number().int(),
  foodTypeIds: z.array(z.uuid()),
  custom: z.boolean().describe("false: los tipos de comida de siempre"),
});

const idParams = z.object({ campaignId: z.uuid() });

/** Campañas y momentos del día del inicio (ADR 0104). */
export const campaignRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  const actorOf = (request: Parameters<typeof authOf>[0]) => ({ userId: authOf(request).userId, requestId: request.id });

  app.get(
    "/public/cities/:citySlug/moment",
    {
      config: { cacheSeconds: 30 },
      schema: {
        tags: ["campaigns"],
        summary: "Lo de arriba del inicio: la campaña activa o la colección de la hora",
        description:
          "La campaña activa de mayor prioridad que se muestra a esta hora en la ciudad; si no hay, la colección del momento del día (desayuno, almuerzo, merienda, cena). Solo productos que se pueden pedir ahora. `moment: null` si no hay nada. 404 si la ciudad no existe.",
        params: z.object({ citySlug: z.string().min(1).max(100) }),
        response: {
          200: z.object({
            moment: z
              .object({
                kind: z.enum(["CAMPAIGN", "DAYPART"]),
                campaignId: z.uuid().nullable().describe("Para contar vistas y atribuir pedidos (origen CAMPAIGN)"),
                daypart: daypartKey.nullable(),
                title: z.string(),
                subtitle: z.string().nullable(),
                imageUrl: z.string().nullable(),
                sponsorName: z.string().nullable(),
                products: z.array(productSchema),
                merchants: z.array(z.object({ slug: z.string(), name: z.string(), logoUrl: z.string().nullable(), coverUrl: z.string().nullable() })),
              })
              .nullable(),
          }),
          404: errorResponses[404],
        },
      },
    },
    async (request) => {
      const moment = await cityMoment(db, request.params.citySlug);
      if (moment === undefined) throw notFound("Ciudad");
      return { moment };
    },
  );

  app.post(
    "/public/campaigns/:campaignId/events",
    {
      config: { rateLimit: { max: 600, timeWindow: "1 minute" } },
      schema: {
        tags: ["campaigns"],
        summary: "Registrar una vista, un toque o un producto agregado",
        params: idParams,
        body: z.object({ kind: z.enum(["impression", "click", "add"]) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await trackCampaign(db, request.params.campaignId, request.body.kind);
      return reply.code(204).send(null);
    },
  );

  // --- Admin ---

  app.get(
    "/admin/campaigns",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["campaigns"],
        summary: "Campañas, con sus métricas",
        description: "Activas primero, después pausadas, programadas y terminadas.",
        security,
        querystring: z.object({ cityId: z.uuid().optional() }),
        response: { 200: z.array(campaignSchema), ...errorResponses },
      },
    },
    (request) => listCampaigns(db, { cityId: request.query.cityId }),
  );

  app.post(
    "/admin/campaigns",
    {
      onRequest: requireAdmin,
      schema: { tags: ["campaigns"], summary: "Crear una campaña", security, body: campaignBody, response: { 201: campaignSchema, ...errorResponses } },
    },
    async (request, reply) => reply.code(201).send(await createCampaign(db, request.body, actorOf(request))),
  );

  app.get(
    "/admin/campaigns/:campaignId",
    {
      onRequest: requireAdmin,
      schema: { tags: ["campaigns"], summary: "Una campaña", security, params: idParams, response: { 200: campaignSchema, ...errorResponses } },
    },
    (request) => getCampaign(db, request.params.campaignId),
  );

  app.put(
    "/admin/campaigns/:campaignId",
    {
      onRequest: requireAdmin,
      schema: { tags: ["campaigns"], summary: "Editar una campaña", security, params: idParams, body: campaignBody, response: { 200: campaignSchema, ...errorResponses } },
    },
    (request) => updateCampaign(db, request.params.campaignId, request.body, actorOf(request)),
  );

  app.post(
    "/admin/campaigns/:campaignId/pause",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["campaigns"],
        summary: "Pausar o reanudar",
        security,
        params: idParams,
        body: z.object({ paused: z.boolean() }),
        response: { 200: campaignSchema, ...errorResponses },
      },
    },
    (request) => setCampaignPaused(db, request.params.campaignId, request.body.paused, actorOf(request)),
  );

  app.delete(
    "/admin/campaigns/:campaignId",
    {
      onRequest: requireAdmin,
      schema: { tags: ["campaigns"], summary: "Borrar una campaña", description: "Los pedidos que trajo conservan el origen.", security, params: idParams, response: { 204: z.null(), ...errorResponses } },
    },
    async (request, reply) => {
      await deleteCampaign(db, request.params.campaignId, actorOf(request));
      return reply.code(204).send(null);
    },
  );

  app.put(
    "/admin/campaigns/:campaignId/image",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["campaigns"],
        summary: "Subir la imagen de la campaña",
        description: "multipart/form-data con la imagen en `file`: JPG, PNG o WebP, hasta 2 MB. Se recorta a 2:1 alrededor de focusX/focusY; el recorte mide al menos 720 × 360.",
        consumes: ["multipart/form-data"],
        security,
        params: idParams,
        querystring: z.object({ focusX: z.coerce.number().min(0).max(100).default(50), focusY: z.coerce.number().min(0).max(100).default(50) }),
        response: { 200: campaignSchema, ...errorResponses },
      },
    },
    async (request) => setCampaignImage(db, request.params.campaignId, await readUpload(request), { x: request.query.focusX, y: request.query.focusY }, actorOf(request)),
  );

  app.delete(
    "/admin/campaigns/:campaignId/image",
    {
      onRequest: requireAdmin,
      schema: { tags: ["campaigns"], summary: "Quitar la imagen", security, params: idParams, response: { 200: campaignSchema, ...errorResponses } },
    },
    (request) => removeCampaignImage(db, request.params.campaignId, actorOf(request)),
  );

  app.get(
    "/admin/campaign-products",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["campaigns"],
        summary: "Productos de la ciudad para elegir a mano",
        description: "Por nombre (`q`), o por id (`ids`, separados por coma) para mostrar los ya elegidos.",
        security,
        querystring: z.object({ cityId: z.uuid(), q: z.string().max(80).optional(), ids: z.string().max(2000).optional() }),
        response: {
          200: z.array(z.object({ productId: z.uuid(), name: z.string(), imageUrl: z.string().nullable(), priceMinor: z.number().int(), merchant: z.object({ id: z.uuid(), name: z.string() }) })),
          ...errorResponses,
        },
      },
    },
    (request) => {
      const ids = request.query.ids?.split(",").filter((id) => z.uuid().safeParse(id).success);
      return searchCampaignProducts(db, { cityId: request.query.cityId, q: request.query.q, ids });
    },
  );

  app.get(
    "/admin/home-dayparts",
    {
      onRequest: requireAdmin,
      schema: { tags: ["campaigns"], summary: "Momentos del día y sus tipos de comida", security, response: { 200: z.array(daypartSchema), ...errorResponses } },
    },
    () => getDayparts(db),
  );

  app.put(
    "/admin/home-dayparts/:key",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["campaigns"],
        summary: "Elegir los tipos de comida de un momento del día",
        description: "Vacío: ese momento no se muestra.",
        security,
        params: z.object({ key: daypartKey }),
        body: z.object({ foodTypeIds: z.array(z.uuid()).max(30) }),
        response: { 200: z.array(daypartSchema), ...errorResponses },
      },
    },
    (request) => saveDaypart(db, request.params.key, request.body.foodTypeIds, actorOf(request)),
  );
};
