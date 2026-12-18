import { DELIVERY_COURIERS, isValidCuit, MerchantStatus, OnboardingIssue } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses, notFound } from "../../lib/errors";
import { readUpload, uploadDescription } from "../../lib/uploads";
import { idParamsSchema, nameSchema, nonEmptyPatch } from "../../lib/schemas";
import { listPublicCategories } from "../catalog/service";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { listCityDishes, listCityOrderableProducts, merchantIdsSellingCategory, merchantPriceLevels } from "../menu/service";
import { POPULAR_PRODUCTS, popularCityProductCounts } from "../orders/service";
import { publicOfferSchema } from "../promotions/routes";
import { featuredMerchantIdsInCity } from "../ads/featured";
import { headlineOffers, merchantsWithFreeDelivery } from "../promotions/service";
import { publicRatingSchema } from "../ratings/routes";
import { publicRatings } from "../ratings/service";
import {
  approveMerchant,
  createBranch,
  createBranchClosure,
  deleteBranchClosure,
  createZone,
  getListingSettings,
  getMerchantForAdmin,
  getMerchantForMember,
  listApprovedMerchantsInCity,
  listBranchIdsInCity,
  listMerchantsForAdmin,
  listMyMerchants,
  registerMerchant,
  rejectMerchant,
  setCardPaymentExempt,
  setHomemade,
  setMerchantSuspended,
  updateListingSettings,
  addCancellationStrike,
  replaceBranchHours,
  submitMerchant,
  updateBranch,
  setMerchantAvailability,
  updateMerchantProfile,
  setMerchantImage,
  updateDeliveryCouriers,
  updatePaymentSettings,
  updateZone,
} from "./service";

// ---------------------------------------------------------------------------
// Esquemas
// ---------------------------------------------------------------------------

const statusSchema = z.enum(Object.values(MerchantStatus) as [MerchantStatus, ...MerchantStatus[]]);
const roleSchema = z.enum(["OWNER", "OPERATOR"]);

const availabilitySchema = z
  .object({
    pausedAt: z.string().nullable().describe("Pausado desde (manual); null = toma pedidos"),
    delay: z
      .object({ minutes: z.number().int(), until: z.string().describe("Termina sola a esta hora") })
      .nullable()
      .describe("Demora vigente; null = sin demora"),
  })
  .describe("Pausa y demora por mucho trabajo (ADR 0056)");

const availabilityBody = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("OPEN") }),
  z.object({ mode: z.literal("PAUSED") }),
  z.object({ mode: z.literal("DELAYED"), delayMinutes: z.union([z.literal(15), z.literal(30), z.literal(45)]) }),
]);

const merchantSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  legalName: z.string(),
  taxId: z.string(),
  slug: z.string(),
  categoryId: z.uuid(),
  homemade: z.boolean().describe("«Hecho en casa» (ADR 0073)"),
  contactPhone: z.string(),
  contactEmail: z.string().nullable(),
  logoUrl: z.string().nullable().describe("Relativa a la API (`/media/...`) en modo local"),
  coverUrl: z.string().nullable(),
  prepMinutes: z.number().int().nullable().describe("Minutos que tarda en preparar un pedido típico (ADR 0029)"),
  deliveryCouriers: z.enum(DELIVERY_COURIERS).nullable().describe("Quién reparte (ADR 0101): con VOYYA o BOTH se pide repartidor solo al marcar listo; null = no eligió"),
  payment: z.object({
    acceptsCash: z.boolean(),
    acceptsTransfer: z.boolean(),
    acceptsCard: z.boolean().describe("Tiene Mercado Pago conectado (ADR 0021)"),
    cardExempt: z.boolean().describe("Puede aparecer en la app sin Mercado Pago (ADR 0071)"),
    transfer: z.object({ alias: z.string().nullable(), cbu: z.string().nullable(), holder: z.string().nullable() }).nullable(),
  }),
  status: statusSchema,
  rejectionReason: z.string().nullable(),
  submittedAt: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  availability: availabilitySchema,
});


const openingRangeSchema = z.object({
  weekday: z.number().int().min(0).max(6).describe("0 = domingo … 6 = sábado"),
  opensAt: z.string().regex(/^([01]\d|2[0-4]):[0-5]\d$/, "Formato HH:MM"),
  closesAt: z
    .string()
    .regex(/^([01]\d|2[0-4]):[0-5]\d$/, "Formato HH:MM")
    .describe("Si es menor o igual que opensAt, el rango cruza la medianoche"),
});

const schedulingSchema = z.object({
  enabled: z.boolean().describe("Acepta pedidos programados"),
  scheduledOnly: z.boolean().describe("No acepta pedidos inmediatos; el cliente debe elegir una franja"),
  leadMinutes: z.number().int().min(15).max(2880).describe("Anticipación mínima en minutos"),
  maxDays: z.number().int().min(1).max(14).describe("Hasta cuántos días adelante"),
  slotCapacity: z.number().int().min(1).max(500).nullable().describe("Pedidos por franja de 30 min; null = sin límite"),
});

const zoneSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  feeMinor: z.number().int().describe("Tarifa de envío en centavos"),
  minOrderMinor: z.number().int().describe("Pedido mínimo en centavos"),
  maxDistanceM: z.number().int().nullable().describe("Hasta qué distancia en metros desde la sucursal llega; null = sin radio (ADR 0037)"),
  active: z.boolean(),
});

const branchSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  cityId: z.uuid(),
  addressLine: z.string(),
  addressNotes: z.string().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  phone: z.string().nullable(),
  timezone: z.string(),
  acceptsPickup: z.boolean(),
  acceptsDelivery: z.boolean(),
  active: z.boolean(),
  scheduling: schedulingSchema,
  hours: z.array(openingRangeSchema),
  zones: z.array(zoneSchema),
  closures: z
    .array(z.object({ id: z.uuid(), startsOn: z.string(), endsOn: z.string(), reason: z.string() }))
    .describe("Cierres excepcionales vigentes o futuros (fecha local de la sucursal)"),
});

const onboardingSchema = z.object({
  ready: z.boolean(),
  problems: z.array(
    z.object({
      issue: z.enum(Object.values(OnboardingIssue) as [OnboardingIssue, ...OnboardingIssue[]]),
      branchId: z.uuid().optional(),
    }),
  ),
});

const merchantDetailSchema = merchantSchema.extend({
  branches: z.array(branchSchema),
  onboarding: onboardingSchema,
  strikes: z
    .array(z.object({ level: z.number().int(), reason: z.string(), createdAt: z.string() }))
    .describe("Advertencias por cancelaciones vigentes (90 días, ADR 0038): 1 aviso, 2 baja en la lista, 3 local pausado"),
});

const ownerSchema = z.object({ id: z.uuid(), email: z.string().nullable(), phone: z.string().nullable() }).nullable();

const phoneSchema = z.string().trim().min(6).max(30);
const cuitSchema = z
  .string()
  .trim()
  .refine(isValidCuit, { message: "CUIT inválido (revisá el dígito verificador)" });
const amountSchema = z.number().int().min(0).max(10_000_000);

const registerBody = z.object({
  displayName: nameSchema,
  legalName: z.string().trim().min(2).max(120),
  taxId: cuitSchema.describe("CUIT, con o sin guiones"),
  categoryId: z.uuid().describe("Rubro (categoría de tipo MERCHANT)"),
  contactPhone: phoneSchema,
  contactEmail: z.email().nullable().optional(),
});

const updateMerchantBody = nonEmptyPatch(
  registerBody.partial().extend({
    prepMinutes: z
      .number()
      .int()
      .min(5)
      .max(120)
      .nullable()
      .optional()
      .describe("Minutos que tarda en preparar un pedido típico; se puede cambiar con el comercio aprobado (ADR 0029)"),
  }),
);

const branchBody = z.object({
  name: nameSchema,
  cityId: z.uuid(),
  addressLine: z.string().trim().min(3).max(160),
  addressNotes: z.string().trim().max(200).nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  acceptsPickup: z.boolean().optional(),
  acceptsDelivery: z.boolean().optional(),
  active: z.boolean().optional(),
  scheduling: schedulingSchema.partial().optional(),
});

const paymentSettingsBody = z.object({
  acceptsCash: z.boolean(),
  acceptsTransfer: z.boolean(),
  transfer: z
    .object({
      alias: z.string().trim().max(40).nullable().optional(),
      cbu: z.string().trim().max(30).nullable().optional().describe("CBU o CVU (22 dígitos)"),
      holder: z.string().trim().max(120).nullable().optional().describe("Titular de la cuenta"),
    })
    .nullable()
    .optional(),
});

const zoneBody = z.object({
  name: nameSchema,
  description: z.string().trim().max(300).nullable().optional().describe("Barrios o calles que cubre"),
  feeMinor: amountSchema,
  minOrderMinor: amountSchema.optional(),
  maxDistanceM: z
    .number()
    .int()
    .min(100)
    .max(30_000)
    .nullable()
    .optional()
    .describe("Radio en metros desde la sucursal (100 m a 30 km); null = sin radio, el cliente elige la zona"),
  active: z.boolean().optional(),
});

const merchantParams = z.object({ merchantId: z.uuid() });
const branchParams = merchantParams.extend({ branchId: z.uuid() });
const zoneParams = branchParams.extend({ zoneId: z.uuid() });

const security = [{ bearerAuth: [] }];
const actorOf = (request: Parameters<typeof authOf>[0]) => ({
  userId: authOf(request).userId,
  requestId: request.id,
});

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

export const merchantRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  // --- Comercio (dueño / miembros) ---

  app.post(
    "/merchants",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Registrar un comercio (queda en borrador; quien lo crea es el dueño)",
        security,
        body: registerBody,
        response: { 201: merchantDetailSchema, ...errorResponses },
      },
    },
    async (request, reply) => reply.code(201).send(await registerMerchant(db, request.body, actorOf(request))),
  );

  app.get(
    "/me/merchants",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Comercios de los que soy miembro",
        security,
        response: { 200: z.array(merchantSchema.extend({ role: roleSchema })), 401: errorResponses[401] },
      },
    },
    (request) => listMyMerchants(db, authOf(request).userId),
  );

  app.get(
    "/merchants/:merchantId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Detalle de un comercio propio (sucursales, horarios, zonas y checklist)",
        description: "Si no sos miembro responde 404, sin revelar si el comercio existe.",
        security,
        params: merchantParams,
        response: { 200: merchantDetailSchema.extend({ role: roleSchema }), ...errorResponses },
      },
    },
    (request) => getMerchantForMember(db, request.params.merchantId, authOf(request).userId),
  );

  app.patch(
    "/merchants/:merchantId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Editar datos del comercio",
        description:
          "En borrador o rechazado se edita todo. Aprobado: solo nombre visible y contacto. En revisión o suspendido: nada.",
        security,
        params: merchantParams,
        body: updateMerchantBody,
        response: { 200: merchantDetailSchema, ...errorResponses },
      },
    },
    (request) => updateMerchantProfile(db, request.params.merchantId, request.body, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/availability",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Abierto, con demora o pausado (ADR 0056)",
        description:
          "Cualquier miembro, con el comercio aprobado. PAUSED: no toma pedidos para ya hasta que lo saquen. DELAYED: suma minutos al tiempo estimado durante una hora y termina sola.",
        security,
        params: merchantParams,
        body: availabilityBody,
        response: { 200: availabilitySchema, ...errorResponses },
      },
    },
    (request) => setMerchantAvailability(db, request.params.merchantId, request.body, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/payment-settings",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Medios de pago y datos de transferencia",
        description: "Solo el dueño. Se puede cambiar con el comercio aprobado. Al menos un medio; transferencia exige titular y alias o CBU/CVU.",
        security,
        params: merchantParams,
        body: paymentSettingsBody,
        response: { 200: merchantDetailSchema, ...errorResponses },
      },
    },
    (request) => updatePaymentSettings(db, request.params.merchantId, request.body, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/delivery-couriers",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Quién reparte los pedidos con envío (ADR 0101)",
        description:
          "Solo el dueño. OWN: los manda el comercio. VOYYA o BOTH: al marcar listo un pedido con envío se pide repartidor solo, primero a los del comercio (ADR 0052).",
        security,
        params: merchantParams,
        body: z.object({ couriers: z.enum(DELIVERY_COURIERS) }),
        response: { 200: merchantDetailSchema, ...errorResponses },
      },
    },
    (request) => updateDeliveryCouriers(db, request.params.merchantId, request.body.couriers, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/images/:kind",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Subir o reemplazar el logo o la portada",
        description: `Solo el dueño. Logo: cuadrado 512 px. Portada: 1600 × 640. ${uploadDescription}`,
        consumes: ["multipart/form-data"],
        security,
        params: merchantParams.extend({ kind: z.enum(["logo", "cover"]) }),
        response: { 200: merchantDetailSchema, ...errorResponses },
      },
    },
    async (request) =>
      setMerchantImage(db, request.params.merchantId, request.params.kind, await readUpload(request), actorOf(request)),
  );

  app.delete(
    "/merchants/:merchantId/images/:kind",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Quitar el logo o la portada",
        security,
        params: merchantParams.extend({ kind: z.enum(["logo", "cover"]) }),
        response: { 200: merchantDetailSchema, ...errorResponses },
      },
    },
    (request) => setMerchantImage(db, request.params.merchantId, request.params.kind, null, actorOf(request)),
  );

  app.post(
    "/merchants/:merchantId/submit",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Enviar a revisión",
        description: "Requiere el checklist completo; si falta algo responde 409 con `details.problems`.",
        security,
        params: merchantParams,
        response: { 200: merchantDetailSchema, ...errorResponses },
      },
    },
    (request) => submitMerchant(db, request.params.merchantId, actorOf(request)),
  );

  app.post(
    "/merchants/:merchantId/branches",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Crear sucursal",
        security,
        params: merchantParams,
        body: branchBody,
        response: { 201: branchSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await createBranch(db, request.params.merchantId, request.body, actorOf(request))),
  );

  app.patch(
    "/merchants/:merchantId/branches/:branchId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Editar o desactivar una sucursal",
        security,
        params: branchParams,
        body: nonEmptyPatch(branchBody.partial()),
        response: { 200: branchSchema, ...errorResponses },
      },
    },
    (request) =>
      updateBranch(db, request.params.merchantId, request.params.branchId, request.body, actorOf(request)),
  );

  app.post(
    "/merchants/:merchantId/branches/:branchId/closures",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Agregar un cierre excepcional (feriado, vacaciones)",
        description: "Días completos, inclusive, en la fecha local de la sucursal. Hasta 60 días; no en el pasado.",
        security,
        params: branchParams,
        body: z.object({
          startsOn: z.iso.date().describe("YYYY-MM-DD"),
          endsOn: z.iso.date().describe("YYYY-MM-DD, igual o posterior"),
          reason: z.string().trim().min(2).max(80).describe("Lo ve el cliente: «Feriado», «Vacaciones»"),
        }),
        response: { 201: branchSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await createBranchClosure(db, request.params.merchantId, request.params.branchId, request.body, actorOf(request))),
  );

  app.delete(
    "/merchants/:merchantId/branches/:branchId/closures/:closureId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Quitar un cierre excepcional",
        security,
        params: branchParams.extend({ closureId: z.uuid() }),
        response: { 200: branchSchema, ...errorResponses },
      },
    },
    (request) =>
      deleteBranchClosure(db, request.params.merchantId, request.params.branchId, request.params.closureId, actorOf(request)),
  );

  app.put(
    "/merchants/:merchantId/branches/:branchId/hours",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Reemplazar el horario semanal de la sucursal",
        security,
        params: branchParams,
        body: z.object({ ranges: z.array(openingRangeSchema).max(50) }),
        response: { 200: branchSchema, ...errorResponses },
      },
    },
    (request) =>
      replaceBranchHours(
        db,
        request.params.merchantId,
        request.params.branchId,
        request.body.ranges,
        actorOf(request),
      ),
  );

  app.post(
    "/merchants/:merchantId/branches/:branchId/zones",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Crear zona de envío",
        security,
        params: branchParams,
        body: zoneBody,
        response: { 201: zoneSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await createZone(db, request.params.merchantId, request.params.branchId, request.body, actorOf(request))),
  );

  app.patch(
    "/merchants/:merchantId/branches/:branchId/zones/:zoneId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["merchants"],
        summary: "Editar o desactivar una zona de envío",
        security,
        params: zoneParams,
        body: nonEmptyPatch(zoneBody.partial()),
        response: { 200: zoneSchema, ...errorResponses },
      },
    },
    (request) =>
      updateZone(
        db,
        request.params.merchantId,
        request.params.branchId,
        request.params.zoneId,
        request.body,
        actorOf(request),
      ),
  );

  // --- Público ---

  app.get(
    "/public/cities/:citySlug/merchants",
    {
      config: { cacheSeconds: 10 },
      schema: {
        tags: ["merchants"],
        summary: "Comercios aprobados con sucursal activa en la ciudad (abiertos primero)",
        description: "404 si la ciudad no existe o está inactiva.",
        params: z.object({ citySlug: z.string().min(1).max(100) }),
        querystring: z.object({
          categoryId: z.uuid().optional().describe("Filtrar por rubro"),
          collection: z.literal("postres").optional().describe("Postres: heladerías y comercios que venden helados, tortas u otros postres"),
          productCategoryId: z
            .uuid()
            .optional()
            .describe("Filtrar por tipo de comida: comercios con productos de esa categoría o de su rama (ADR 0027)"),
        }),
        response: {
          200: z.array(
            z.object({
              id: z.uuid(),
              slug: z.string(),
              displayName: z.string(),
              categoryId: z.uuid(),
              openNow: z.boolean(),
              acceptsPickup: z.boolean(),
              acceptsDelivery: z.boolean(),
              minDeliveryFeeMinor: z.number().int().nullable(),
              logoUrl: z.string().nullable(),
              coverUrl: z.string().nullable(),
              prepMinutes: z.number().int().nullable().describe("Minutos de preparación, con la demora sumada; null = sin cargar"),
              paused: z.boolean().describe("Pausado por el comercio: va con los cerrados y no se puede pedir para ya (ADR 0056)"),
              delayMinutes: z.number().int().nullable().describe("Demora vigente en minutos (ya sumada); null = sin demora"),
              opensNext: z
                .object({
                  inDays: z.number().int().describe("0 = hoy, 1 = mañana…"),
                  weekday: z.number().int().describe("0 = domingo … 6 = sábado"),
                  time: z.string().describe("Hora local HH:MM"),
                })
                .nullable()
                .describe("Cerrado ahora: cuándo vuelve a abrir (próximos 7 días); null si está abierto o no abre"),
              schedulingEnabled: z.boolean().describe("Acepta pedidos programados"),
              scheduledOnly: z.boolean().describe("Todas las sucursales activas de esta ciudad requieren pedidos programados"),
              isNew: z.boolean().describe("Aprobado en los últimos 30 días: «Nuevo en Voyya»"),
              food: z.boolean().describe("Rubro de comida: entra en «Platos para probar» (ADR 0073)"),
              homemade: z.boolean().describe("«Hecho en casa» (ADR 0073)"),
              freeDelivery: z.boolean().describe("Tiene envío gratis vigente (sección del inicio, ADR 0073)"),
              featuredRank: z
                .number()
                .int()
                .nullable()
                .describe("Destacado pago ahora (ADR 0073): va primero en la lista con «Publicidad», en este orden. Null si no. Solo abiertos"),
              offer: publicOfferSchema.nullable().describe("Su oferta vigente más llamativa (ADR 0030); null si no tiene"),
              rating: publicRatingSchema,
              priceLevel: z
                .union([z.literal(1), z.literal(2), z.literal(3)])
                .nullable()
                .describe("1 = $, 2 = $$, 3 = $$$ según la mediana de sus precios; null sin productos (ADR 0028)"),
            }),
          ),
          404: errorResponses[404],
        },
      },
    },
    async (request) => {
      const { categoryId, collection, productCategoryId } = request.query;
      const merchantIds = productCategoryId
        ? await merchantIdsSellingCategory(db, productCategoryId)
        : undefined;
      let dessertSellers;
      if (collection === "postres") {
        const categories = await listPublicCategories(db);
        const dessertSlugs = new Set(["helados", "pasteleria", "postres", "alfajores-y-budines", "box-dulces"]);
        const dessertIds = categories.filter((c) => c.kind === "PRODUCT" && dessertSlugs.has(c.slug)).map((c) => c.id);
        dessertSellers = {
          heladeriaId: categories.find((c) => c.kind === "MERCHANT" && c.slug === "heladerias")?.id,
          merchantIds: await merchantIdsSellingCategory(db, ...dessertIds),
        };
      }
      const list = await listApprovedMerchantsInCity(db, request.params.citySlug, {
        categoryId,
        merchantIds,
        dessertSellers,
      });
      if (!list) throw notFound("Ciudad");
      const ids = list.map((m) => m.id);
      const [levels, offers, ratings, freeDelivery, featured] = await Promise.all([
        merchantPriceLevels(db, ids),
        headlineOffers(db, ids),
        publicRatings(db, ids),
        merchantsWithFreeDelivery(db, ids),
        // Solo los abiertos: un comercio cerrado no se publicita (ADR 0073).
        featuredMerchantIdsInCity(db, request.params.citySlug, list.filter((m) => m.openNow).map((m) => m.id)),
      ]);
      const featuredRank = new Map(featured.map((id, i) => [id, i]));
      return list.map((m) => ({
        ...m,
        priceLevel: levels.get(m.id) ?? null,
        offer: offers.get(m.id) ?? null,
        rating: ratings.get(m.id) ?? null,
        freeDelivery: freeDelivery.has(m.id),
        featuredRank: featuredRank.get(m.id) ?? null,
      }));
    },
  );

  app.get(
    "/public/cities/:citySlug/offers",
    {
      config: { cacheSeconds: 10 },
      schema: {
        tags: ["merchants"],
        summary: "Ofertas vigentes de los comercios de la ciudad (banner del inicio)",
        description: "Una por comercio (la más llamativa), solo de comercios abiertos ahora (ADR 0030, ADR 0073). Los cupones no se publican. 404 si la ciudad no existe.",
        params: z.object({ citySlug: z.string().min(1).max(100) }),
        response: {
          200: z.array(
            z.object({
              merchant: z.object({ slug: z.string(), name: z.string(), openNow: z.boolean(), logoUrl: z.string().nullable(), coverUrl: z.string().nullable() }),
              offer: publicOfferSchema,
            }),
          ),
          404: errorResponses[404],
        },
      },
    },
    async (request) => {
      const merchants = await listApprovedMerchantsInCity(db, request.params.citySlug);
      if (!merchants) throw notFound("Ciudad");
      // Un comercio cerrado no se publicita (ADR 0073).
      const open = merchants.filter((m) => m.openNow);
      const offers = await headlineOffers(db, open.map((m) => m.id));
      return open
        .filter((m) => offers.has(m.id))
        .map((m) => ({
          merchant: { slug: m.slug, name: m.displayName, openNow: m.openNow, logoUrl: m.logoUrl, coverUrl: m.coverUrl },
          offer: offers.get(m.id)!,
        }));
    },
  );

  app.get(
    "/public/cities/:citySlug/dishes",
    {
      config: { cacheSeconds: 30 },
      schema: {
        tags: ["merchants"],
        summary: "Platos para probar: productos con foto de los comercios de la ciudad",
        description:
          "Activos y no pausados, de comercios de comida (rubro gastronomía) abiertos ahora, con sucursal en la ciudad. Repartidos entre comercios (ADR 0028, ADR 0073). 404 si la ciudad no existe.",
        params: z.object({ citySlug: z.string().min(1).max(100) }),
        querystring: z.object({ limit: z.coerce.number().int().min(1).max(30).default(12) }),
        response: {
          200: z.array(
            z.object({
              productId: z.uuid(),
              name: z.string(),
              imageUrl: z.string(),
              fromPriceMinor: z.number().int().describe("Precio de lista (con variantes, la más barata)"),
              merchant: z.object({ slug: z.string(), name: z.string(), openNow: z.boolean() }),
            }),
          ),
          404: errorResponses[404],
        },
      },
    },
    async (request) => {
      const merchants = await listApprovedMerchantsInCity(db, request.params.citySlug);
      if (!merchants) throw notFound("Ciudad");
      // Solo comida, y de comercios abiertos: un producto del súper o un local cerrado no van acá (ADR 0073).
      return listCityDishes(db, merchants.filter((m) => m.food && m.openNow), request.query.limit);
    },
  );

  app.get("/public/cities/:citySlug/popular-products", {
    config: { cacheSeconds: 30 },
    schema: {
      tags: ["merchants"], summary: "Lo más pedido por ciudad: productos en pedidos completados en los últimos 14 días",
      description: "Hasta 6 productos con al menos 3 pedidos distintos entregados o retirados en sucursales de esta ciudad. Solo productos públicos disponibles de comercios de comida aprobados con sucursal activa local. Una compra de muchas unidades cuenta una vez. 404 para ciudades inexistentes o inactivas.",
      params: z.object({ citySlug: z.string().min(1).max(100) }),
      response: { 200: z.array(z.object({ productId: z.uuid(), name: z.string(), imageUrl: z.string().nullable(),
        fromPriceMinor: z.number().int(), orderCount: z.number().int().min(3),
        merchant: z.object({ slug: z.string(), name: z.string(), openNow: z.boolean() }) })), 404: errorResponses[404] },
    },
  }, async (request) => {
    const all = await listApprovedMerchantsInCity(db, request.params.citySlug);
    if (!all) throw notFound("Ciudad");
    // Solo comercios de comida (ADR 0073): un producto del súper no va al lado de una pizza.
    const merchants = all.filter((m) => m.food);
    const branchIds = await listBranchIdsInCity(db, request.params.citySlug, merchants.map((merchant) => merchant.id));
    // Primero el ranking y después el catálogo: solo se leen los productos que se vendieron, no todos los de la ciudad.
    const ranking = await popularCityProductCounts(db, branchIds);
    const candidates = await listCityOrderableProducts(db, merchants, ranking.map((r) => r.productId));
    const byId = new Map(candidates.map((product) => [product.productId, product]));
    return ranking
      .flatMap(({ productId, orderCount }) => (byId.has(productId) ? [{ ...byId.get(productId)!, orderCount }] : []))
      .slice(0, POPULAR_PRODUCTS.limit);
  });

  // --- Administración ---

  app.get(
    "/admin/merchants",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Comercios, filtrables por estado",
        description: "Primero los que están en revisión (el más antiguo arriba); el resto, lo más reciente primero.",
        security,
        querystring: z.object({ status: statusSchema.optional() }),
        response: {
          200: z.array(merchantSchema.extend({ owner: ownerSchema, branchCount: z.number().int() })),
          401: errorResponses[401],
          403: errorResponses[403],
        },
      },
    },
    (request) => listMerchantsForAdmin(db, request.query.status),
  );

  app.get(
    "/admin/merchants/:id",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Detalle de un comercio para revisión",
        security,
        params: idParamsSchema,
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => getMerchantForAdmin(db, request.params.id),
  );

  const listingSettingsSchema = z.object({
    requireCardPayment: z.boolean().describe("Sin Mercado Pago conectado (ni excepción) no aparece en la app"),
    updatedAt: z.string().nullable(),
  });

  app.get(
    "/merchant-listing-settings",
    {
      schema: {
        tags: ["merchants"],
        summary: "Qué hace falta para aparecer en la app (ADR 0071)",
        response: { 200: listingSettingsSchema, ...errorResponses },
      },
    },
    () => getListingSettings(db),
  );

  app.put(
    "/admin/merchant-listing-settings",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Exigir (o no) Mercado Pago para aparecer en la app",
        security,
        body: z.object({ requireCardPayment: z.boolean() }),
        response: { 200: listingSettingsSchema, ...errorResponses },
      },
    },
    (request) => updateListingSettings(db, request.body, actorOf(request)),
  );

  app.put(
    "/admin/merchants/:id/card-payment-exempt",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Dejar que el comercio aparezca en la app sin Mercado Pago",
        security,
        params: idParamsSchema,
        body: z.object({ exempt: z.boolean() }),
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => setCardPaymentExempt(db, request.params.id, request.body.exempt, actorOf(request)),
  );

  app.put(
    "/admin/merchants/:id/homemade",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Poner o sacar el sello «Hecho en casa» (ADR 0073)",
        security,
        params: idParamsSchema,
        body: z.object({ homemade: z.boolean() }),
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => setHomemade(db, request.params.id, request.body.homemade, actorOf(request)),
  );

  app.post(
    "/admin/merchants/:id/approve",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Aprobar un comercio en revisión",
        security,
        params: idParamsSchema,
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => approveMerchant(db, request.params.id, actorOf(request)),
  );

  app.post(
    "/admin/merchants/:id/strikes",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Advertir a un comercio por cancelaciones (control de fugas)",
        description:
          "El nivel es la cantidad de advertencias de los últimos 90 días: 1 aviso en el panel, 2 baja en la lista de la app, 3 pausa del local (queda suspendido). El motivo lo ve el comercio (ADR 0038).",
        security,
        params: idParamsSchema,
        body: z.object({ reason: z.string().trim().min(5).max(300) }),
        response: { 200: z.object({ level: z.number().int(), suspended: z.boolean() }), ...errorResponses },
      },
    },
    (request) => addCancellationStrike(db, request.params.id, request.body.reason, actorOf(request)),
  );

  app.post(
    "/admin/merchants/:id/suspend",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Suspender un comercio aprobado",
        description: "Desaparece de la app y no recibe pedidos nuevos; puede terminar los que tiene en curso. El motivo lo ve el comercio.",
        security,
        params: idParamsSchema,
        body: z.object({ reason: z.string().trim().min(5).max(500) }),
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => setMerchantSuspended(db, request.params.id, true, request.body.reason, actorOf(request)),
  );

  app.post(
    "/admin/merchants/:id/reactivate",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Reactivar un comercio suspendido",
        security,
        params: idParamsSchema,
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => setMerchantSuspended(db, request.params.id, false, null, actorOf(request)),
  );

  app.post(
    "/admin/merchants/:id/reject",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["admin"],
        summary: "Rechazar un comercio en revisión, con motivo visible para el comercio",
        security,
        params: idParamsSchema,
        body: z.object({ reason: z.string().trim().min(5).max(500) }),
        response: { 200: merchantDetailSchema.extend({ owner: ownerSchema }), ...errorResponses },
      },
    },
    (request) => rejectMerchant(db, request.params.id, request.body.reason, actorOf(request)),
  );
};
