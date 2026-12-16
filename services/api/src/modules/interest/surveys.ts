import {
  checkSurvey,
  cleanSource,
  lostPerMonthMinor,
  signupAnswers,
  type SurveyAnswers,
  type SurveyAudience,
  surveyQuestions,
} from "@pedilo/domain";
import { and, desc, eq, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { badRequest } from "../../lib/errors";
import { type CustomerAnswers, interestSignups, type MerchantAnswers, surveyResponses } from "./schema";
import { upsertSignup } from "./service";

/** Cuestionarios para clientes y comercios (ADR 0089). Se pueden contestar sin dejar datos. */
export interface SurveyInput {
  audience: SurveyAudience;
  answers: SurveyAnswers;
  /** Celular, o email si es un cliente. */
  contact?: string | null | undefined;
  source?: string | null | undefined;
  /** Campo que una persona no ve: si viene con algo, lo llenó un bot. */
  trap?: string | undefined;
}

export async function saveSurvey(db: Db, input: SurveyInput, now = new Date()): Promise<void> {
  if (input.trap) return;
  const checked = checkSurvey(input.audience, input.answers);
  if (!checked.ok) throw badRequest("Revisá las respuestas marcadas.", { reason: "INVALID_ANSWERS", fields: checked.errors });
  const { answers } = checked;
  await db.transaction(async (tx) => {
    const contact = input.contact;
    const signupId = contact
      ? await upsertSignup(
          tx,
          {
            contact,
            name: text(answers.personName) ?? undefined,
            source: input.source,
            audience: input.audience,
            answers: signupAnswers(input.audience, answers) as unknown as CustomerAnswers | MerchantAnswers,
          },
          { keepAnswers: true, now },
        )
      : null;
    const values = { answers, signupId, audience: input.audience };
    await tx
      .insert(surveyResponses)
      .values({ ...values, source: cleanSource(input.source) })
      .onConflictDoUpdate({ target: surveyResponses.signupId, set: { ...values, updatedAt: now } });
  });
}

const text = (value: SurveyAnswers[string]) => (typeof value === "string" ? value : null);

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
};

/** Conteo de cada pregunta de opciones, sin nombres ni textos escritos. */
export async function surveyTotals(db: Db, audience: SurveyAudience) {
  const rows = await db.select().from(surveyResponses).where(eq(surveyResponses.audience, audience)).orderBy(desc(surveyResponses.createdAt));
  const questions = surveyQuestions(audience).flatMap((q) => {
    if (q.type !== "choice") return [];
    const picked = rows.flatMap((r) => (r.answers[q.key] === undefined ? [] : [new Set([r.answers[q.key]].flat())]));
    return [{ key: q.key, answered: picked.length, counts: Object.keys(q.options).map((option) => ({ option, count: picked.filter((p) => p.has(option)).length })) }];
  });
  const losses = rows.flatMap((r) => lostPerMonthMinor(r.answers.lostOrders, r.answers.ticketMinor) ?? []);
  return {
    rows,
    totals: {
      total: rows.length,
      questions,
      merchantsLosing: losses.length,
      lostPerMonthMinor: median(losses),
      ordersNeeded: median(rows.flatMap((r) => (typeof r.answers.ordersNeeded === "number" ? [r.answers.ordersNeeded] : []))),
    },
  };
}

const MAX_COMMENTS = 100;
const MAX_RESPONSES = 100;

/** Lo mismo, más lo que escribieron: solo para el admin. */
export async function surveyReport(db: Db, audience: SurveyAudience) {
  const { rows, totals } = await surveyTotals(db, audience);
  const responses = await db
    .select({ id: surveyResponses.id, phone: interestSignups.phone, email: interestSignups.email, answers: surveyResponses.answers, createdAt: surveyResponses.createdAt })
    .from(surveyResponses)
    .leftJoin(interestSignups, eq(interestSignups.id, surveyResponses.signupId))
    // Un comercio siempre dice cuál es; un cliente, solo si dejó su nombre.
    .where(and(eq(surveyResponses.audience, audience), audience === "CUSTOMER" ? sql`${surveyResponses.answers} ? 'personName'` : undefined))
    .orderBy(desc(surveyResponses.createdAt))
    .limit(MAX_RESPONSES);
  return {
    ...totals,
    /** Quién contestó: el que no dejó su celular no aparece en «Interesados». */
    responses: responses.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    comments: rows
      .flatMap((r) =>
        (["fairPrice", "dependsOn", "doubts"] as const).flatMap((question) => {
          const said = text(r.answers[question]);
          return said ? [{ question, text: said, businessName: text(r.answers.businessName), createdAt: r.createdAt.toISOString() }] : [];
        }),
      )
      .slice(0, MAX_COMMENTS),
  };
}
