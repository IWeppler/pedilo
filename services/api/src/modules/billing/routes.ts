import { MerchantCategory, PlanCode, SettlementStatus } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import type { PaymentsContext } from "../payments/service";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { contactSchema } from "../interest/routes";
import { listMerchantDirectory, MERCHANT_SITUATIONS } from "./merchant-directory";
import {
  createBillingCheckout,
  getMerchantDebt,
  getMerchantDebtForAdmin,
  setBillingPauseExempt,
} from "./merchant-debt";
import { getMerchantSubscription, getSubscriptionForAdmin, recordSubscriptionPayment, saveSubscription } from "./subscriptions";
import {
  assignMerchantPlan,
  createAdjustment,
  createPricingVersion,
  getActivePricing,
  getMerchantBilling,
  getMerchantBillingForAdmin,
  getServiceFeeSettings,
  listPricingVersions,
  updateServiceFeeSettings,
} from "./service";
import {
  closeSettlementWeek,
  DEFAULT_SETTLEMENT_CONFIG,
  getSettlementForAdmin,
  getSettlementForMerchant,
  recordSettlementPayment,
  type SettlementConfig,
} from "./settlements";

const planSchema = z.enum(Object.values(PlanCode) as [PlanCode, ...PlanCode[]]);
const categorySchema = z.enum(Object.values(MerchantCategory) as [MerchantCategory, ...MerchantCategory[]]);
const minor = z.number().int().min(0).max(1_000_000_000);
const monthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const subscriptionSummary = z.object({
  amountMinor: z.number().int().nullable(),
  paidMinor: z.number().int(),
  outstandingMinor: z.number().int(),
  status: z.enum(["NOT_ENROLLED", "PENDING", "PARTIALLY_PAID", "PAID", "OVERDUE"]),
  payments: z.array(z.object({ id: z.uuid(), amountMinor: minor, reference: z.string().nullable(), createdAt: z.string() })),
});
const bps = z.number().int().min(0).max(10_000);
const capSchema = minor.nullable();

const planTermsSchema = z.object({
  monthlyFeeMinor: minor.describe("Mensualidad en centavos"),
  baseRateBps: bps.describe("Tasa base en puntos básicos (400 = 4%)"),
  maxBranches: z.number().int().min(1).max(100),
  maxUsers: z.number().int().min(1).max(100),
});

const pricingFields = {
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9.-]{1,48}$/, "Usá minúsculas, números, puntos y guiones")
    .describe("Identificador inmutable, p. ej. v0.5"),
  brackets: z
    .array(
      z.object({
        upToMinor: minor.nullable().describe("Límite superior del tramo en centavos; null en el último"),
        rateFactorBps: bps.describe("Porción de la tasa base en este tramo (10000 = 100%)"),
      }),
    )
    .min(1)
    .max(10),
  capsByCategory: z
    .object(
      Object.fromEntries(Object.values(MerchantCategory).map((c) => [c, capSchema])) as Record<MerchantCategory, typeof capSchema>,
    )
    .describe("Tope de comisión por pedido según el rubro; null = sin tope"),
  plans: z.object(
    Object.fromEntries(Object.values(PlanCode).map((p) => [p, planTermsSchema])) as Record<PlanCode, typeof planTermsSchema>,
  ),
};

const pricingSchema = z.object({
  ...pricingFields,
  effectiveFrom: z.string(),
  notes: z.string().nullable(),
  createdAt: z.string(),
});

const settlementStatusSchema = z.enum(Object.values(SettlementStatus) as [SettlementStatus, ...SettlementStatus[]]);

const settlementSchema = z.object({
  id: z.uuid(),
  merchant: z.object({ id: z.uuid(), name: z.string() }),
  periodStart: z.string(),
  periodEnd: z.string().describe("Corte: entran los asientos anteriores a este instante"),
  totalMinor: z.number().int(),
  paidMinor: z.number().int(),
  outstandingMinor: z.number().int(),
  entryCount: z.number().int(),
  dueAt: z.string(),
  status: settlementStatusSchema,
  createdAt: z.string(),
});

const settlementDetailSchema = settlementSchema.extend({
  payments: z.array(
    z.object({
      id: z.uuid(),
      amountMinor: z.number().int(),
      method: z.enum(["TRANSFER", "CASH", "OTHER", "MERCADO_PAGO"]).describe("MERCADO_PAGO: lo pagó el comercio desde su panel (ADR 0068)"),
      reference: z.string().nullable(),
      paidAt: z.string(),
      createdAt: z.string(),
    }),
  ),
  entries: z.array(
    z.object({
      id: z.uuid(),
      kind: z.string(),
      amountMinor: z.number().int(),
      description: z.string(),
      orderId: z.uuid().nullable(),
      createdAt: z.string(),
    }),
  ),
});

const billingSchema = z.object({
  plan: planTermsSchema.extend({ code: planSchema, since: z.string().nullable().describe("null = nunca asignado (Emprendedor)") }),
  category: categorySchema,
  categoryDefaulted: z.boolean().describe("El rubro no tiene categoría de comisión: se usa la de emprendedores"),
  capMinor: z.number().int().nullable().describe("Tope por pedido del rubro; null = sin tope"),
  pricing: pricingSchema,
  balanceMinor: z.number().int().describe("Lo que el comercio debe: asientos − pagos"),
  unsettledMinor: z.number().int().describe("Parte del saldo que todavía no entró en una liquidación"),
  settlements: z.array(settlementSchema),
  history: z.array(z.object({ code: planSchema, startsAt: z.string(), endsAt: z.string().nullable(), reason: z.string().nullable() })),
  entries: z.array(
    z.object({
      id: z.uuid(),
      kind: z
        .enum(["ACCRUED", "ADJUSTMENT", "PROMO_CREDIT", "AD_FEE", "SERVICE_FEE"])
        .describe(
          "PROMO_CREDIT: crédito por una promo de Voyya (ADR 0047). AD_FEE: cargo por publicidad (ADR 0048). " +
            "SERVICE_FEE: tarifa de servicio que el comercio cobró en efectivo o por transferencia (ADR 0049)",
        ),
      amountMinor: z.number().int(),
      description: z.string(),
      orderId: z.uuid().nullable(),
      createdAt: z.string(),
    }),
  ),
});

const merchantParams = z.object({ merchantId: z.uuid() });
const security = [{ bearerAuth: [] }];
const actorOf = (request: Parameters<typeof authOf>[0]) => ({ userId: authOf(request).userId, requestId: request.id });

const settlementParams = z.object({ settlementId: z.uuid() });

const debtSchema = z.object({
  totalMinor: z.number().int().describe("Todo lo pendiente: cuotas y liquidaciones, vencidas o no"),
  items: z.array(
    z.object({
      kind: z.enum(["SUBSCRIPTION", "SETTLEMENT"]),
      month: monthSchema.nullable().describe("Mes de la cuota"),
      settlementId: z.uuid().nullable(),
      startsAt: z.string().describe("Desde cuándo cuenta la mora: el día 1 del mes, o el vencimiento de la liquidación"),
      outstandingMinor: z.number().int(),
    }),
  ),
  stage: z.enum(["CURRENT", "NOTICE", "WARNING", "PAUSED"]).describe("Mora: día 1 aviso, día 5 advertencia, día 10 pausa (ADR 0068)"),
  day: z.number().int().describe("Día de mora; 0 sin mora"),
  pauseAt: z.string().nullable().describe("Cuándo se pausa, o se pausó, si sigue sin pagar"),
  pausedAt: z.string().nullable().describe("Pausado por mora desde: no aparece en la app"),
  exempt: z.boolean().describe("El admin lo eximió de la pausa"),
  checkoutAvailable: z.boolean().describe("Hay link de pago de Mercado Pago"),
});

export const billingRoutes: FastifyPluginAsyncZod<{
  db: Db;
  settlement?: SettlementConfig | undefined;
  payments?: PaymentsContext | null | undefined;
}> = async (app, { db, settlement = DEFAULT_SETTLEMENT_CONFIG, payments = null }) => {
  // --- Lo que el comercio debe, link de pago y mora (ADR 0068) ---

  app.get("/merchants/:merchantId/debt", {
    onRequest: requireAuth,
    schema: {
      tags: ["billing"], summary: "Lo pendiente de pago y la mora", security, params: merchantParams,
      querystring: z.object({
        sync: z.enum(["true", "false"]).optional().describe("Confirmar antes con Mercado Pago los pagos sin confirmar"),
      }),
      response: { 200: debtSchema, ...errorResponses },
    },
  }, (request) => getMerchantDebt(db, payments, request.params.merchantId, authOf(request).userId, { sync: request.query.sync === "true" }));

  app.post("/merchants/:merchantId/debt/checkout", {
    onRequest: requireAuth,
    schema: {
      tags: ["billing"],
      summary: "Link de Mercado Pago por todo lo pendiente",
      description: "Reutiliza el link de la última hora si el monto no cambió. 409 NOTHING_DUE; 503 CHECKOUT_UNAVAILABLE.",
      security, params: merchantParams,
      response: { 200: z.object({ url: z.url(), amountMinor: z.number().int() }), ...errorResponses },
    },
  }, (request) => createBillingCheckout(db, payments, request.params.merchantId, authOf(request).userId));

  app.get("/admin/merchants/:merchantId/debt", {
    onRequest: requireAdmin,
    schema: { tags: ["billing"], security, params: merchantParams, response: { 200: debtSchema, ...errorResponses } },
  }, (request) => getMerchantDebtForAdmin(db, payments, request.params.merchantId));

  app.put("/admin/merchants/:merchantId/billing-pause-exempt", {
    onRequest: requireAdmin,
    schema: {
      tags: ["billing"], summary: "Eximir de la pausa por mora", security, params: merchantParams,
      body: z.object({ exempt: z.boolean() }),
      response: { 200: debtSchema, ...errorResponses },
    },
  }, (request) => setBillingPauseExempt(db, payments, request.params.merchantId, request.body.exempt, actorOf(request)));

  app.get("/admin/merchant-directory", {
    onRequest: requireAdmin,
    schema: {
      tags: ["billing"],
      summary: "Todos los comercios, con su cuota y su deuda, y los interesados de la web",
      description: "Primero los que esperan revisión, después los que deben (la mora más larga arriba). Los interesados van al final.",
      security,
      response: { 200: z.object({
        requireCardPayment: z.boolean(),
        receivableMinor: z.number().int().describe("Lo que deben entre todos"),
        unsettledMinor: z.number().int().describe("Cargos que todavía no entraron en una liquidación"),
        items: z.array(z.object({
          merchantId: z.uuid().nullable().describe("null = interesado que todavía no se registró"),
          contact: contactSchema.nullable().describe("Los datos que dejó en la web, si todavía no se registró"),
          name: z.string(),
          category: z.string().nullable(),
          phone: z.string().nullable().describe("En formato internacional; null si no es un celular válido"),
          contactPhone: z.string(),
          situation: z.enum(MERCHANT_SITUATIONS),
          missingCard: z.boolean().describe("Aprobado, sin Mercado Pago ni excepción"),
          fee: subscriptionSummary.pick({ status: true }).extend({ amountMinor: z.number().int() }).nullable().describe("Cuota de este mes; null = sin acuerdo"),
          orders30d: z.number().int().describe("Pedidos completados de los últimos 30 días"),
          debtMinor: z.number().int(),
          lateDays: z.number().int().describe("Días de mora; 0 = al día"),
          since: z.string().describe("Cuándo se envió a revisión, se creó o se anotó"),
        })),
      }), ...errorResponses },
    },
  }, () => listMerchantDirectory(db));

  app.get("/admin/merchants/:merchantId/subscription", {
    onRequest: requireAdmin,
    schema: {
      tags: ["billing"], summary: "Acuerdo y cuotas de un comercio, mes por mes", security, params: merchantParams,
      response: { 200: z.object({
        defaultAmountMinor: minor, enrolled: z.boolean(), nextAmountMinor: minor.nullable(),
        months: z.array(subscriptionSummary.extend({ month: monthSchema })),
      }), ...errorResponses },
    },
  }, (request) => getSubscriptionForAdmin(db, request.params.merchantId));

  app.put("/admin/merchants/:merchantId/subscription", {
    onRequest: requireAdmin,
    schema: {
      tags: ["billing"], security, params: merchantParams,
      body: z.object({ amountMinor: minor.nullable() }),
      response: { 200: z.object({ fromMonth: monthSchema }), ...errorResponses },
    },
  }, (request) => saveSubscription(db, request.params.merchantId, request.body.amountMinor, {
    userId: authOf(request).userId, requestId: request.id,
  }));

  app.post("/admin/merchants/:merchantId/subscription/payments", {
    onRequest: requireAdmin,
    schema: {
      tags: ["billing"], security, params: merchantParams,
      body: z.object({ id: z.uuid(), month: monthSchema, amountMinor: minor.positive(), reference: z.string().trim().min(1).max(200).optional() }),
      response: { 200: z.object({ id: z.uuid() }), ...errorResponses },
    },
  }, (request) => recordSubscriptionPayment(db, request.params.merchantId, request.body, {
    userId: authOf(request).userId, requestId: request.id,
  }));

  app.get("/merchants/:merchantId/subscription", {
    onRequest: requireAuth,
    schema: {
      tags: ["billing"], security, params: merchantParams,
      response: { 200: subscriptionSummary.extend({ month: monthSchema }), ...errorResponses },
    },
  }, (request) => getMerchantSubscription(db, request.params.merchantId, authOf(request).userId));

  app.get(
    "/merchants/:merchantId/settlements/:settlementId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["billing"],
        summary: "Detalle de una liquidación del comercio",
        security,
        params: merchantParams.extend(settlementParams.shape),
        response: { 200: settlementDetailSchema, ...errorResponses },
      },
    },
    (request) =>
      getSettlementForMerchant(db, request.params.merchantId, request.params.settlementId, authOf(request).userId),
  );

  // --- Tarifa de servicio al cliente (ADR 0049) ---

  const serviceFeeSchema = z.object({
    amountMinor: z.number().int().describe("Tarifa por pedido, en centavos"),
    startsAt: z.string().nullable().describe("Desde cuándo se cobra; null = todavía no"),
    active: z.boolean().describe("Si hoy se cobra"),
    updatedAt: z.string().nullable(),
  });

  app.get(
    "/admin/service-fee",
    {
      onRequest: requireAdmin,
      schema: { tags: ["billing"], summary: "Tarifa de servicio al cliente", security, response: { 200: serviceFeeSchema, ...errorResponses } },
    },
    () => getServiceFeeSettings(db),
  );

  app.put(
    "/admin/service-fee",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Cambiar la tarifa de servicio al cliente",
        description: "Los pedidos ya hechos conservan la tarifa con la que se crearon.",
        security,
        body: z.object({
          amountMinor: z.number().int().min(0).max(10_000_000),
          startsAt: z.iso.datetime({ offset: true }).nullable(),
        }),
        response: { 200: serviceFeeSchema, ...errorResponses },
      },
    },
    (request) => updateServiceFeeSettings(db, request.body, actorOf(request)),
  );

  app.get(
    "/admin/settlements/:settlementId",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Detalle de una liquidación: asientos y pagos",
        security,
        params: settlementParams,
        response: { 200: settlementDetailSchema, ...errorResponses },
      },
    },
    (request) => getSettlementForAdmin(db, request.params.settlementId),
  );

  app.post(
    "/admin/settlements/:settlementId/payments",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Registrar un pago del comercio",
        description: "Parcial o total. 409 OVERPAYMENT si supera lo pendiente, ALREADY_PAID si ya está pagada. Los pagos no se editan.",
        security,
        params: settlementParams,
        body: z.object({
          amountMinor: z.number().int().min(1).max(1_000_000_000),
          method: z.enum(["TRANSFER", "CASH", "OTHER"]),
          reference: z.string().trim().max(120).nullable().optional().describe("Número de operación o comprobante"),
          paidAt: z.iso.datetime({ offset: true }).optional().describe("Cuándo pagó (por defecto, ahora)"),
        }),
        response: { 201: settlementDetailSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await recordSettlementPayment(db, request.params.settlementId, request.body, actorOf(request))),
  );

  app.post(
    "/admin/settlements/close",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Cerrar la última semana ahora",
        description: "Lo hace solo el worker cada lunes; esto lo corre a mano. Idempotente: no duplica liquidaciones.",
        security,
        response: { 200: z.object({ created: z.number().int() }), ...errorResponses },
      },
    },
    async (request) => ({ created: await closeSettlementWeek(db, { config: settlement, actorUserId: authOf(request).userId }) }),
  );

  app.get(
    "/pricing/current",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["billing"],
        summary: "Versión de pricing vigente (planes, tramos y topes)",
        description: "Para comparar planes y simular comisiones. Son la hipótesis comercial: precios a validar (SPEC §6.1).",
        security,
        response: { 200: pricingSchema, ...errorResponses },
      },
    },
    () => getActivePricing(db),
  );

  app.get(
    "/merchants/:merchantId/billing",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["billing"],
        summary: "Plan, comisiones y estado de cuenta del comercio",
        security,
        params: merchantParams,
        response: { 200: billingSchema, ...errorResponses },
      },
    },
    (request) => getMerchantBilling(db, request.params.merchantId, authOf(request).userId),
  );

  // --- Admin ---

  app.get(
    "/admin/pricing-versions",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Versiones de pricing, la más nueva primero",
        security,
        response: { 200: z.array(pricingSchema), ...errorResponses },
      },
    },
    () => listPricingVersions(db),
  );

  app.post(
    "/admin/pricing-versions",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Crear una versión de pricing (solo hacia adelante)",
        description: "`effectiveFrom` tiene que ser futura. Las versiones no se editan: un cambio es una versión nueva.",
        security,
        body: z.object({
          ...pricingFields,
          effectiveFrom: z.iso.datetime({ offset: true }),
          notes: z.string().trim().max(500).nullable().optional(),
        }),
        response: { 201: pricingSchema, ...errorResponses },
      },
    },
    async (request, reply) => reply.code(201).send(await createPricingVersion(db, request.body, actorOf(request))),
  );

  app.get(
    "/admin/merchants/:merchantId/billing",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Plan y estado de cuenta de un comercio",
        security,
        params: merchantParams,
        response: { 200: billingSchema, ...errorResponses },
      },
    },
    (request) => getMerchantBillingForAdmin(db, request.params.merchantId),
  );

  app.put(
    "/admin/merchants/:merchantId/plan",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Cambiar el plan de un comercio desde ahora",
        description: "Nunca retroactivo: los pedidos ya creados conservan su comisión.",
        security,
        params: merchantParams,
        body: z.object({ plan: planSchema, reason: z.string().trim().max(300).nullable().optional() }),
        response: { 200: billingSchema, ...errorResponses },
      },
    },
    async (request) => {
      await getMerchantBillingForAdmin(db, request.params.merchantId); // 404 si no existe
      await assignMerchantPlan(db, request.params.merchantId, request.body.plan, request.body.reason ?? null, actorOf(request));
      return getMerchantBillingForAdmin(db, request.params.merchantId);
    },
  );

  app.post(
    "/admin/merchants/:merchantId/commission-adjustments",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["billing"],
        summary: "Ajuste manual del saldo de comisiones",
        description: "Asiento compensatorio con motivo: positivo suma deuda, negativo es crédito. Nunca se editan asientos.",
        security,
        params: merchantParams,
        body: z.object({
          amountMinor: z.number().int().min(-100_000_000).max(100_000_000),
          description: z.string().trim().min(3).max(300),
        }),
        response: { 201: billingSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      await getMerchantBillingForAdmin(db, request.params.merchantId);
      await createAdjustment(db, request.params.merchantId, request.body, actorOf(request));
      return reply.code(201).send(await getMerchantBillingForAdmin(db, request.params.merchantId));
    },
  );
};
