import {
  AVAILABILITY_LABELS,
  INTEREST_AUDIENCES,
  EXPENSE_CATEGORY_LABELS,
  GOAL_METRIC_LABELS,
  INTEREST_CATEGORY_LABELS,
  INTEREST_STAGE_LABELS,
  PAID_BY_LABELS,
  PLAN_CATEGORY_LABELS,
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
import { deleteInterest, interestReport, saveInterest, setInterestStage } from "./service";
import { addLaunchExpense, deleteLaunchExpense, getLaunchPlan, saveLaunchPlan } from "./launch-plan";
import { createSponsorLink, listSponsorLinks, revokeSponsorLink, sponsorReport } from "./sponsors";
import { saveSurvey, surveyReport } from "./surveys";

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

const int = z.number().int();
const stage = keysOf(INTEREST_STAGE_LABELS);
const stageCounts = z.object({ NEW: int, CONTACTED: int, MEETING: int, JOINED: int, DISCARDED: int });
const byAudience = { CUSTOMER: int, MERCHANT: int, COURIER: int };
const categoryCounts = z.array(z.object({ category, count: int }));
const progress = z.object({ signups: int, contacted: int, meeting: int, joined: int });
/** Lo que se puede mostrar sin señalar a nadie. */
const summary = {
  totals: z.object(byAudience),
  weeks: z.array(z.object({ week: z.string().describe("Lunes de la semana"), ...byAudience })),
  wouldUse: z.object({ YES: int, MAYBE: int, NO: int }).describe("Solo clientes"),
  categories: categoryCounts.describe("Qué pedirían los clientes"),
  merchantCategories: categoryCounts.describe("Rubros de los comercios anotados"),
  cities: z.array(z.object({ city: z.string(), count: int })),
};

const surveyAudience = z.enum(["CUSTOMER", "MERCHANT"]);
/** La forma fina la valida el dominio, con las mismas preguntas que muestra la web. */
const surveyAnswers = z.record(z.string().max(40), z.union([z.string().max(400), z.array(z.string().max(40)).max(10), z.number()]));
const surveyTotalsSchema = {
  total: int,
  questions: z.array(z.object({ key: z.string(), answered: int, counts: z.array(z.object({ option: z.string(), count: int })) })),
  merchantsLosing: int.describe("Comercios que dijeron que se les caen pedidos"),
  lostPerMonthMinor: int.nullable().describe("Lo que deja de vender por mes el comercio del medio, según sus números"),
  ordersNeeded: int.nullable().describe("Pedidos nuevos por mes que pide el comercio del medio"),
};

const money = int.min(0).max(1_000_000_000);
const line = z.string().trim().max(200);
const paragraph = z.string().trim().max(600);
const planStage = {
  name: line.min(1),
  weeks: int.min(1).max(26),
  startsOn: z.iso.date().nullable(),
  endsOn: z.iso.date().nullable(),
  work: paragraph,
  expected: paragraph,
  requestedWhen: line,
  decision: paragraph,
  chargesServiceFee: z.boolean(),
  chargesSubscription: z.boolean(),
  amounts: z.object({ CONTENT: money, ADS: money, PROMOS: money, PRINT: money, INFRA: money, TAX: money }),
};
const goal = { metric: keysOf(GOAL_METRIC_LABELS), goal: z.number().min(0), alert: z.number().min(0) };
const planBase = {
  ownCategories: z.array(keysOf(PLAN_CATEGORY_LABELS)).max(6).describe("Lo que no se le pide al inversor"),
  usdRateMinor: int.min(100).max(100_000_000).describe("Pesos por dólar, en centavos"),
};
const planTexts = {
  charges: z.array(z.object({ what: line, detail: paragraph })).max(10),
  pending: z.array(z.object({ title: line, detail: paragraph })).max(20),
  assumptions: z.array(paragraph).max(20),
};
const launchPlanSchema = z.object({
  ...planBase,
  stages: z.array(z.object({ ...planStage, goals: z.array(z.object(goal)).max(7) })).min(1).max(6),
  decisionAfterStage: int.min(1).max(6),
  reserveMinor: money,
  fixedMonthlyMinor: money,
  serviceFeeMinor: money,
  subscriptionMinor: money,
  scenarios: z.array(z.object({ name: line.min(1), ordersPerDay: z.array(z.number().min(0).max(10_000)).max(6), payingMerchants: int.min(0).max(1000) })).max(4),
  ...planTexts,
});
const expense = {
  spentOn: z.iso.date(),
  category: keysOf(EXPENSE_CATEGORY_LABELS),
  amountMinor: int.min(1).max(1_000_000_000),
  note: line,
  paidBy: keysOf(PAID_BY_LABELS),
};
const planReport = z.object({
  ...planBase,
  totalMinor: int.describe("Lo que se pide, con la reserva"),
  investedMinor: int.describe("Lo que se pide, sin la reserva"),
  ownMinor: int,
  untilDecisionMinor: int.describe("Lo que se gasta antes de decidir si se sigue"),
  decisionAfterStage: int,
  reserveMinor: int,
  stages: z.array(
    z.object({
      ...planStage,
      budgetMinor: int,
      ownMinor: int,
      cumulativeMinor: int,
      state: z.enum(["PLANNED", "RUNNING", "DONE"]),
      spentMinor: int,
      ownSpentMinor: int,
      incomeMinor: int,
      goals: z.array(z.object({ ...goal, value: z.number().nullable(), status: z.enum(["NO_DATA", "MET", "CLOSE", "ALERT"]) })),
    }),
  ),
  scenarios: z.array(z.object({ name: z.string(), incomeMinor: int, monthlyMinor: int, recoveryMonths: int.nullable(), recoveryAllMonths: int.nullable() })),
  ...planTexts,
});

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

  app.post(
    "/public/surveys",
    {
      config: { rateLimit: { max: 20, timeWindow: "10 minutes" } },
      schema: {
        tags: ["interest"],
        summary: "Contestar un cuestionario",
        description: "El contacto es opcional. 400 INVALID_ANSWERS o INVALID_CONTACT.",
        body: z.object({
          audience: surveyAudience,
          answers: surveyAnswers,
          contact: common.contact.nullish(),
          source: common.source,
          trap: common.trap,
        }),
        response: { 201: z.object({ ok: z.literal(true) }), ...errorResponses },
      },
    },
    async (request, reply) => {
      await saveSurvey(db, request.body);
      return reply.code(201).send({ ok: true as const });
    },
  );

  app.get(
    "/admin/surveys",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Resultados de un cuestionario",
        security,
        querystring: z.object({ audience: surveyAudience }),
        response: {
          200: z.object({
            ...surveyTotalsSchema,
            responses: z
              .array(z.object({ id: z.uuid(), phone: z.string().nullable(), email: z.string().nullable(), answers: surveyAnswers, createdAt: z.string() }))
              .describe("Los comercios, y los clientes que dejaron su nombre. El último primero"),
            comments: z.array(z.object({ question: z.enum(["fairPrice", "dependsOn", "doubts"]), text: z.string(), businessName: z.string().nullable(), createdAt: z.string() })),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => surveyReport(db, request.query.audience),
  );

  app.get(
    "/admin/interest",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Resumen y lista de los formularios de la web",
        security,
        querystring: z.object({ audience: z.enum(INTEREST_AUDIENCES).optional(), stage: stage.optional(), page: z.coerce.number().int().min(1).max(10_000).default(1) }),
        response: {
          200: z.object({
            ...summary,
            stages: z.object({ CUSTOMER: stageCounts, MERCHANT: stageCounts, COURIER: stageCounts }),
            sources: z.array(z.object({ source: z.string().nullable(), count: int, joined: int.describe("Cuántos terminaron sumados") })),
            total: z.number().int().describe("Registros del filtro"),
            page: z.number().int(),
            pageSize: z.number().int(),
            items: z.array(
              z.object({
                id: z.uuid(),
                audience: z.enum(INTEREST_AUDIENCES),
                name: z.string().nullable().describe("Null si vino de un cuestionario sin nombre"),
                phone: z.string().nullable(),
                email: z.string().nullable(),
                city: z.string().nullable(),
                source: z.string().nullable(),
                stage,
                answers: z.union([customerAnswers, merchantAnswers, courierAnswers]),
                survey: surveyAnswers.nullable().describe("Lo que contestó en el cuestionario"),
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

  app.patch(
    "/admin/interest/:id",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Cambiar la etapa de una persona",
        security,
        params: z.object({ id: z.uuid() }),
        body: z.object({ stage }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await setInterestStage(db, request.params.id, request.body.stage, { userId: authOf(request).userId, requestId: request.id });
      return reply.code(204).send(null);
    },
  );

  // --- Informe para patrocinadores (ADR 0087) ---

  app.get(
    "/admin/sponsor-links",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Links al informe para patrocinadores",
        security,
        response: {
          200: z.array(
            z.object({
              id: z.uuid(),
              label: z.string(),
              ordersSince: z.string().nullable(),
              includesPlan: z.boolean(),
              active: z.boolean(),
              expiresAt: z.string(),
              lastViewedAt: z.string().nullable(),
              createdAt: z.string(),
            }),
          ),
          ...errorResponses,
        },
      },
    },
    () => listSponsorLinks(db),
  );

  app.post(
    "/admin/sponsor-links",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Crear un link al informe",
        description: "El token se devuelve una sola vez: se guarda su hash.",
        security,
        body: z.object({
          label: z.string().trim().min(2).max(80).describe("Para quién es; aparece en el informe"),
          expiresInDays: z.number().int().min(1).max(365),
          includesPlan: z.boolean().optional().describe("Muestra el plan de inversión"),
          ordersSince: z.iso.date().nullish().describe("Desde qué día se muestran los pedidos reales. Sin fecha, no se muestran."),
        }),
        response: { 201: z.object({ id: z.uuid(), token: z.string() }), ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await createSponsorLink(db, request.body, { userId: authOf(request).userId, requestId: request.id })),
  );

  app.delete(
    "/admin/sponsor-links/:id",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Dar de baja un link al informe",
        security,
        params: z.object({ id: z.uuid() }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await revokeSponsorLink(db, request.params.id, { userId: authOf(request).userId, requestId: request.id });
      return reply.code(204).send(null);
    },
  );

  // --- Plan de inversión (ADR 0088) ---

  app.get(
    "/admin/launch-plan",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Plan de inversión y gastos",
        security,
        response: { 200: z.object({ plan: launchPlanSchema.nullable(), expenses: z.array(z.object({ id: z.uuid(), ...expense })) }), ...errorResponses },
      },
    },
    () => getLaunchPlan(db),
  );

  app.put(
    "/admin/launch-plan",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Guardar el plan de inversión",
        security,
        body: launchPlanSchema.refine((p) => p.decisionAfterStage <= p.stages.length, { path: ["decisionAfterStage"], message: "Esa etapa no existe." }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await saveLaunchPlan(db, request.body, { userId: authOf(request).userId, requestId: request.id });
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/admin/launch-expenses",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Anotar un gasto del lanzamiento",
        security,
        body: z.object(expense),
        response: { 201: z.object({ id: z.uuid() }), ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await addLaunchExpense(db, request.body, { userId: authOf(request).userId, requestId: request.id })),
  );

  app.delete(
    "/admin/launch-expenses/:id",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["interest"],
        summary: "Borrar un gasto del lanzamiento",
        security,
        params: z.object({ id: z.uuid() }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await deleteLaunchExpense(db, request.params.id, { userId: authOf(request).userId, requestId: request.id });
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/public/sponsor-report",
    {
      config: { rateLimit: { max: 60, timeWindow: "10 minutes" } },
      schema: {
        tags: ["interest"],
        summary: "Informe para patrocinadores",
        description: "Con el token del link. Solo totales, sin datos de personas. 404 si el link venció o se dio de baja.",
        headers: z.object({ "x-report-token": z.string().min(20).max(100) }),
        response: {
          200: z.object({
            label: z.string(),
            generatedAt: z.string(),
            plan: planReport.nullable().describe("Plan de inversión, si el link lo incluye"),
            declared: z.object({
              ...summary,
              otherCities: int.describe("Respuestas de localidades con menos de 5"),
              surveys: z.object({ CUSTOMER: z.object(surveyTotalsSchema).nullable(), MERCHANT: z.object(surveyTotalsSchema).nullable() }).describe("Null con menos de 5 respuestas"),
              progress: z.object({ MERCHANT: progress, COURIER: progress }),
            }),
            actual: z
              .object({
                since: z.string(),
                completedOrders: int,
                customers: int,
                repeatCustomers: int,
                merchants: int,
                weeks: z.array(z.object({ week: z.string(), orders: int })),
              })
              .nullable()
              .describe("Pedidos reales, si el link los incluye"),
          }),
          ...errorResponses,
        },
      },
    },
    async (request, reply) => reply.header("cache-control", "no-store").send(await sponsorReport(db, request.headers["x-report-token"])),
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
