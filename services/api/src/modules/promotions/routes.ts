import { DiscountType, PlatformBenefit, PlatformPromotionKind, PromotionKind } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { createPlatformPromotion, listPlatformPromotions, updatePlatformPromotion } from "./platform";
import { createPromotion, listMerchantPromotions, trackOffer, updatePromotion } from "./service";

const security = [{ bearerAuth: [] }];
const kindSchema = z.enum([PromotionKind.OFFER, PromotionKind.COUPON]);
const discountTypeSchema = z
  .enum([DiscountType.PERCENT, DiscountType.FIXED, DiscountType.NXM, DiscountType.FREE_DELIVERY])
  .describe("NXM: lleva N, paga M (2x1, 3x2). FREE_DELIVERY: el comercio regala el envío (value 0, todo el menú)");
const money = z.number().int().min(0).max(100_000_000);

export const promotionSchema = z.object({
  id: z.uuid(),
  kind: kindSchema.describe("OFFER: se aplica sola. COUPON: con código en el checkout"),
  code: z.string().nullable(),
  title: z.string(),
  discountType: discountTypeSchema,
  value: z.number().int().describe("Porcentaje (1–90), monto en centavos o, en N×M, cuántas lleva"),
  payQuantity: z.number().int().nullable().describe("Solo N×M: cuántas paga"),
  label: z.string().describe("«20% off», «$ 2.000 off», «2x1»"),
  productIds: z.array(z.uuid()).nullable().describe("null = todo el menú"),
  minSubtotalMinor: z.number().int(),
  maxDiscountMinor: z.number().int().nullable(),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  maxRedemptions: z.number().int().nullable(),
  perCustomerLimit: z.number().int().nullable(),
  redemptionsCount: z.number().int().describe("Usos vigentes (sin los de pedidos cancelados)"),
  active: z.boolean(),
  live: z.boolean().describe("Vigente ahora: activa, dentro de fechas y con cupo"),
  state: z.enum(["LIVE", "SCHEDULED", "PAUSED", "EXHAUSTED", "ENDED"]).describe("En qué está ahora"),
  createdAt: z.string(),
});

export const publicOfferSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  label: z.string(),
  discountType: discountTypeSchema,
  value: z.number().int(),
  payQuantity: z.number().int().nullable(),
  productIds: z.array(z.uuid()).nullable(),
  productNames: z.array(z.string()).nullable().describe("A qué productos aplica, para mostrarlo (null = todo el menú)"),
  minSubtotalMinor: z.number().int(),
  maxDiscountMinor: z.number().int().nullable(),
  endsAt: z.string().nullable(),
});

const promotionBody = z.object({
  kind: kindSchema,
  code: z.string().trim().max(20).nullable().optional().describe("Solo cupones: 3 a 20 letras o números"),
  title: z.string().trim().min(3).max(60),
  discountType: discountTypeSchema,
  value: z.number().int().min(0).max(100_000_000).describe("0 en envío gratis"),
  payQuantity: z.number().int().min(1).max(9).nullable().optional().describe("Solo N×M: cuántas paga (menos que `value`)"),
  productIds: z.array(z.uuid()).max(200).nullable().optional().describe("null u omitido = todo el menú"),
  minSubtotalMinor: money.optional(),
  maxDiscountMinor: money.min(1).nullable().optional(),
  startsAt: z.iso.datetime({ offset: true }).nullable().optional().describe("Omitido = desde ahora"),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  maxRedemptions: z.number().int().min(1).max(1_000_000).nullable().optional(),
  perCustomerLimit: z.number().int().min(1).max(100).nullable().optional().describe("Cupones: 1 si se omite"),
  active: z.boolean().optional(),
});

const merchantParams = z.object({ merchantId: z.uuid() });

export const promotionRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  const actorOf = (request: Parameters<typeof authOf>[0]) => ({ userId: authOf(request).userId, requestId: request.id });

  app.get(
    "/merchants/:merchantId/promotions",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["promotions"],
        summary: "Promociones del comercio (ofertas y cupones)",
        security,
        params: merchantParams,
        response: { 200: z.array(promotionSchema), ...errorResponses },
      },
    },
    (request) => listMerchantPromotions(db, request.params.merchantId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/promotions",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["promotions"],
        summary: "Crear una oferta o un cupón",
        description: "Solo el dueño. Las paga el comercio (ADR 0030). 409 CODE_TAKEN si ya tiene un cupón con ese código.",
        security,
        params: merchantParams,
        body: promotionBody,
        response: { 201: promotionSchema, ...errorResponses },
      },
    },
    async (request, reply) => reply.code(201).send(await createPromotion(db, request.params.merchantId, request.body, actorOf(request))),
  );

  app.put(
    "/merchants/:merchantId/promotions/:promotionId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["promotions"],
        summary: "Editar una promoción (todo menos el tipo)",
        description: "Solo el dueño. Para pausarla, `active: false`. El cupo no puede quedar por debajo de los usos.",
        security,
        params: merchantParams.extend({ promotionId: z.uuid() }),
        body: promotionBody,
        response: { 200: promotionSchema, ...errorResponses },
      },
    },
    (request) => updatePromotion(db, request.params.merchantId, request.params.promotionId, request.body, actorOf(request)),
  );

  // ---------------------------------------------------------------------------
  // Promos de Voyya (ADR 0047): solo admin.
  // ---------------------------------------------------------------------------

  app.get(
    "/admin/platform-promotions",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["promotions"],
        summary: "Promos de Voyya",
        description: "Bienvenida, envío gratis, cupones de campaña y descuentos por ciudad. `fundedMinor`: lo que lleva pagado Voyya.",
        security,
        response: { 200: z.array(platformPromotionSchema), ...errorResponses },
      },
    },
    () => listPlatformPromotions(db),
  );

  app.post(
    "/admin/platform-promotions",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["promotions"],
        summary: "Crear una promo de Voyya",
        description: "La paga Voyya: se le acredita al comercio en la liquidación. 409 CODE_TAKEN si el código ya existe.",
        security,
        body: platformPromotionBody,
        response: { 201: platformPromotionSchema, ...errorResponses },
      },
    },
    async (request, reply) => reply.code(201).send(await createPlatformPromotion(db, request.body, actorOf(request))),
  );

  app.put(
    "/admin/platform-promotions/:promotionId",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["promotions"],
        summary: "Editar una promo de Voyya (todo menos el tipo)",
        security,
        params: z.object({ promotionId: z.uuid() }),
        body: platformPromotionBody,
        response: { 200: platformPromotionSchema, ...errorResponses },
      },
    },
    (request) => updatePlatformPromotion(db, request.params.promotionId, request.body, actorOf(request)),
  );

  app.post(
    "/public/offers/:promotionId/events",
    {
      // Alto: con datos móviles muchas personas salen por la misma IP. Frena a quien infla el contador.
      config: { rateLimit: { max: 600, timeWindow: "1 minute" } },
      schema: {
        tags: ["promotions"],
        summary: "Registrar una impresión o un clic de una oferta de la home",
        description: "Contador por día, como los banners. Si la oferta no existe no pasa nada: es una métrica.",
        params: z.object({ promotionId: z.uuid() }),
        body: z.object({ kind: z.enum(["impression", "click"]) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await trackOffer(db, request.params.promotionId, request.body.kind);
      return reply.code(204).send(null);
    },
  );
};

const platformKindSchema = z
  .enum([PlatformPromotionKind.AUTO, PlatformPromotionKind.COUPON, PlatformPromotionKind.WELCOME])
  .describe("AUTO: sola por ciudad/comercios y fechas. COUPON: con código. WELCOME: primer pedido del cliente");
const platformBenefitSchema = z.enum([PlatformBenefit.PERCENT, PlatformBenefit.FIXED, PlatformBenefit.FREE_DELIVERY]);

const platformPromotionSchema = z.object({
  id: z.uuid(),
  kind: platformKindSchema,
  code: z.string().nullable(),
  title: z.string(),
  benefit: platformBenefitSchema,
  value: z.number().int().describe("Porcentaje (1–90), monto en centavos o 0 en envío gratis"),
  label: z.string().describe("«20% off», «$ 2.000 off», «Envío gratis»"),
  minSubtotalMinor: z.number().int(),
  maxDiscountMinor: z.number().int().nullable(),
  cityIds: z.array(z.uuid()).nullable().describe("null = todas las ciudades"),
  merchantIds: z.array(z.uuid()).nullable().describe("null = todos los comercios"),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  maxRedemptions: z.number().int().nullable(),
  perCustomerLimit: z.number().int().nullable(),
  redemptionsCount: z.number().int(),
  fundedMinor: z.number().int().describe("Descuento que lleva pagado Voyya en pedidos vigentes"),
  active: z.boolean(),
  live: z.boolean(),
  createdAt: z.string(),
});

const platformPromotionBody = z.object({
  kind: platformKindSchema,
  code: z.string().trim().max(30).nullable().optional(),
  title: z.string().trim().min(3).max(60),
  benefit: platformBenefitSchema,
  value: z.number().int().min(0).max(100_000_000),
  minSubtotalMinor: money.optional(),
  maxDiscountMinor: z.number().int().min(1).max(100_000_000).nullable().optional(),
  cityIds: z.array(z.uuid()).max(200).nullable().optional(),
  merchantIds: z.array(z.uuid()).max(500).nullable().optional(),
  startsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  maxRedemptions: z.number().int().min(1).max(10_000_000).nullable().optional(),
  perCustomerLimit: z.number().int().min(1).max(1000).nullable().optional(),
  active: z.boolean().optional(),
});
