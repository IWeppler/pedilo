import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses, notFound } from "../../lib/errors";
import { readUpload } from "../../lib/uploads";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { AdBannerStatus } from "./schema";
import {
  approveBanner,
  BANNER,
  createBanner,
  getAdSettings,
  listBannersForAdmin,
  listCityBanners,
  listMerchantBanners,
  MAX_BANNER_DAYS,
  rejectBanner,
  setBannerImage,
  setBannerPaused,
  submitBanner,
  trackBanner,
  updateAdSettings,
  updateBanner,
} from "./service";

const security = [{ bearerAuth: [] }];
const actorOf = (request: Parameters<typeof authOf>[0]) => ({ userId: authOf(request).userId, requestId: request.id });
const statusSchema = z.enum([AdBannerStatus.DRAFT, AdBannerStatus.IN_REVIEW, AdBannerStatus.APPROVED, AdBannerStatus.REJECTED]);

const bannerSchema = z.object({
  id: z.uuid(),
  merchantId: z.uuid(),
  merchantName: z.string(),
  cityId: z.uuid(),
  title: z.string(),
  imageUrl: z.string().nullable(),
  status: statusSchema,
  phase: z
    .enum(["DRAFT", "IN_REVIEW", "REJECTED", "SCHEDULED", "LIVE", "PAUSED", "ENDED"])
    .describe("Derivado: SCHEDULED/LIVE/PAUSED/ENDED salen de las fechas y la pausa de un aprobado"),
  rejectionReason: z.string().nullable(),
  startsAt: z.string(),
  endsAt: z.string(),
  days: z.number().int(),
  priceMinor: z.number().int().describe("Días × tarifa; se cobra al aprobarse, en la liquidación"),
  paused: z.boolean(),
  impressions: z.number().int(),
  clicks: z.number().int(),
  events: z.array(z.object({ action: z.string(), reason: z.string().nullable(), createdAt: z.string() })).describe("Historial de moderación"),
  createdAt: z.string(),
});

const bannerBody = z.object({
  cityId: z.uuid(),
  title: z.string().trim().min(3).max(80).describe("Texto alternativo: qué dice o muestra el banner"),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
});

const merchantParams = z.object({ merchantId: z.uuid() });
const bannerParams = merchantParams.extend({ bannerId: z.uuid() });

/** Banners de los comercios con moderación (ADR 0048). */
export const adsRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  app.get(
    "/merchants/:merchantId/banners/specs",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ads"],
        summary: "Reglas y tarifa de los banners",
        security,
        params: merchantParams,
        response: {
          200: z.object({
            minWidth: z.number().int(),
            minHeight: z.number().int(),
            recommendedWidth: z.number().int(),
            recommendedHeight: z.number().int(),
            maxBytes: z.number().int(),
            maxDays: z.number().int(),
            dailyPriceMinor: z.number().int(),
          }),
          ...errorResponses,
        },
      },
    },
    async () => ({
      minWidth: BANNER.minWidth,
      minHeight: BANNER.minHeight,
      recommendedWidth: BANNER.width,
      recommendedHeight: BANNER.height,
      maxBytes: BANNER.maxBytes,
      maxDays: MAX_BANNER_DAYS,
      dailyPriceMinor: (await getAdSettings(db)).bannerDailyMinor,
    }),
  );

  app.get(
    "/merchants/:merchantId/banners",
    {
      onRequest: requireAuth,
      schema: { tags: ["ads"], summary: "Banners del comercio", security, params: merchantParams, response: { 200: z.array(bannerSchema), ...errorResponses } },
    },
    (request) => listMerchantBanners(db, request.params.merchantId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/banners",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ads"],
        summary: "Crear un banner (borrador)",
        description: "Solo el dueño. En una ciudad donde tenga sucursal, hasta 90 días.",
        security,
        params: merchantParams,
        body: bannerBody,
        response: { 201: bannerSchema, ...errorResponses },
      },
    },
    async (request, reply) => reply.code(201).send(await createBanner(db, request.params.merchantId, request.body, actorOf(request))),
  );

  app.put(
    "/merchants/:merchantId/banners/:bannerId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ads"],
        summary: "Editar un borrador o un rechazado",
        description: "409 BANNER_LOCKED si ya está aprobado; BANNER_IN_REVIEW si está en revisión.",
        security,
        params: bannerParams,
        body: bannerBody,
        response: { 200: bannerSchema, ...errorResponses },
      },
    },
    (request) => updateBanner(db, request.params.merchantId, request.params.bannerId, request.body, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/banners/:bannerId/image",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ads"],
        summary: "Subir la imagen del banner",
        description:
          "multipart/form-data con la imagen en `file`: JPG, PNG o WebP, hasta 2 MB. Se recorta a 2:1 alrededor de " +
          "focusX/focusY (0 a 100, default 50) y el recorte tiene que medir al menos 720 × 360 (400 LOW_RESOLUTION).",
        consumes: ["multipart/form-data"],
        security,
        params: bannerParams,
        querystring: z.object({ focusX: z.coerce.number().min(0).max(100).default(50), focusY: z.coerce.number().min(0).max(100).default(50) }),
        response: { 200: bannerSchema, ...errorResponses },
      },
    },
    async (request) =>
      setBannerImage(
        db,
        request.params.merchantId,
        request.params.bannerId,
        await readUpload(request),
        { x: request.query.focusX, y: request.query.focusY },
        actorOf(request),
      ),
  );

  app.post(
    "/merchants/:merchantId/banners/:bannerId/submit",
    {
      onRequest: requireAuth,
      schema: { tags: ["ads"], summary: "Enviar a revisión", security, params: bannerParams, response: { 200: bannerSchema, ...errorResponses } },
    },
    (request) => submitBanner(db, request.params.merchantId, request.params.bannerId, actorOf(request)),
  );

  app.post(
    "/merchants/:merchantId/banners/:bannerId/pause",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["ads"],
        summary: "Pausar o reanudar un banner aprobado",
        description: "No vuelve a revisión; el cobro no se devuelve.",
        security,
        params: bannerParams,
        body: z.object({ paused: z.boolean() }),
        response: { 200: bannerSchema, ...errorResponses },
      },
    },
    (request) => setBannerPaused(db, request.params.merchantId, request.params.bannerId, request.body.paused, actorOf(request)),
  );

  // --- Configuración (admin) ---

  const settingsSchema = z.object({
    bannerDailyMinor: z.number().int().describe("Precio de un día de banner, en centavos"),
    maxBannersPerCity: z.number().int().describe("Banners aprobados a la vez por ciudad"),
    updatedAt: z.string().nullable(),
  });

  app.get(
    "/admin/ads/settings",
    {
      onRequest: requireAdmin,
      schema: { tags: ["ads"], summary: "Tarifa y cupo de la publicidad", security, response: { 200: settingsSchema, ...errorResponses } },
    },
    () => getAdSettings(db),
  );

  app.put(
    "/admin/ads/settings",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ads"],
        summary: "Cambiar la tarifa y el cupo de la publicidad",
        description: "Los banners ya enviados a revisión conservan el precio con el que se cotizaron.",
        security,
        body: z.object({
          bannerDailyMinor: z.number().int().min(0).max(100_000_000),
          maxBannersPerCity: z.number().int().min(1).max(50),
        }),
        response: { 200: settingsSchema, ...errorResponses },
      },
    },
    (request) => updateAdSettings(db, request.body, actorOf(request)),
  );

  // --- Moderación ---

  app.get(
    "/admin/banners",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ads"],
        summary: "Moderación publicitaria",
        description: "Sin `status`: todos menos los borradores.",
        security,
        querystring: z.object({ status: statusSchema.optional() }),
        response: { 200: z.array(bannerSchema), ...errorResponses },
      },
    },
    (request) => listBannersForAdmin(db, request.query.status),
  );

  app.post(
    "/admin/banners/:bannerId/approve",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ads"],
        summary: "Aprobar un banner",
        description: "Carga el cobro en la liquidación. 409 NO_SLOTS si la ciudad no tiene lugar en esas fechas.",
        security,
        params: z.object({ bannerId: z.uuid() }),
        response: { 200: bannerSchema, ...errorResponses },
      },
    },
    (request) => approveBanner(db, request.params.bannerId, actorOf(request)),
  );

  app.post(
    "/admin/banners/:bannerId/reject",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ads"],
        summary: "Rechazar o pedir cambios",
        description: "Con un motivo concreto: el comercio lo ve, corrige y reenvía.",
        security,
        params: z.object({ bannerId: z.uuid() }),
        body: z.object({ reason: z.string().trim().min(10).max(500) }),
        response: { 200: bannerSchema, ...errorResponses },
      },
    },
    (request) => rejectBanner(db, request.params.bannerId, request.body.reason, actorOf(request)),
  );

  // --- App ---

  app.get(
    "/public/cities/:citySlug/banners",
    {
      schema: {
        tags: ["ads"],
        summary: "Banners vigentes de la ciudad",
        description: "Se muestran con la etiqueta «Publicidad».",
        params: z.object({ citySlug: z.string().min(1).max(100) }),
        response: {
          200: z.array(z.object({ id: z.uuid(), imageUrl: z.string(), title: z.string(), merchant: z.object({ slug: z.string(), name: z.string() }) })),
          404: errorResponses[404],
        },
      },
    },
    async (request) => {
      const banners = await listCityBanners(db, request.params.citySlug);
      if (!banners) throw notFound("Ciudad");
      return banners;
    },
  );

  app.post(
    "/public/banners/:bannerId/events",
    {
      schema: {
        tags: ["ads"],
        summary: "Registrar una impresión o un clic",
        params: z.object({ bannerId: z.uuid() }),
        body: z.object({ kind: z.enum(["impression", "click"]) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await trackBanner(db, request.params.bannerId, request.body.kind);
      return reply.code(204).send(null);
    },
  );
};
