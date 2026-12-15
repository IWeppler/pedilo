import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { errorResponses } from "../../lib/errors";
import { authOf, requireAdmin } from "../identity/auth-plugin";
import { aiUsageReport, getAiSettings, updateAiSettings } from "./service";

const security = [{ bearerAuth: [] }];
const settingsSchema = z.object({
  menuReadsPerDay: z.number().int().describe("Lecturas de carta por comercio y por día; 0 = apagada"),
  updatedAt: z.string().nullable(),
});
const totals = { calls: z.number().int(), failed: z.number().int(), costMicros: z.number().int().describe("Micro-dólares (US$ 1 = 1.000.000)") };

/** Uso de IA en el admin (ADR 0075): cupo y gasto del mes. */
export const aiRoutes: FastifyPluginAsyncZod<{ db: Db; timeZone: string }> = async (app, { db, timeZone }) => {
  app.get(
    "/admin/ai/settings",
    {
      onRequest: requireAdmin,
      schema: { tags: ["ai"], summary: "Cupo de las funciones con IA", security, response: { 200: settingsSchema, ...errorResponses } },
    },
    () => getAiSettings(db),
  );

  app.put(
    "/admin/ai/settings",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ai"],
        summary: "Cambiar el cupo de las funciones con IA",
        security,
        body: z.object({ menuReadsPerDay: z.number().int().min(0).max(200) }),
        response: { 200: settingsSchema, ...errorResponses },
      },
    },
    (request) => updateAiSettings(db, request.body, { userId: authOf(request).userId, requestId: request.id }),
  );

  app.get(
    "/admin/ai/usage",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["ai"],
        summary: "Gasto en IA de un mes, total y por comercio",
        security,
        querystring: z.object({ month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Formato AAAA-MM").optional() }),
        response: {
          200: z.object({
            month: z.string(),
            ...totals,
            byMerchant: z.array(
              z.object({ merchantId: z.uuid(), merchantName: z.string(), ...totals, inputTokens: z.number().int(), outputTokens: z.number().int() }),
            ),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => aiUsageReport(db, request.query.month, timeZone),
  );
};
