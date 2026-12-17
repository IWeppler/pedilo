import {
  checkSurvey,
  cleanSource,
  signupAnswers,
  type SurveyAnswers,
  type SurveyAudience,
} from "@pedilo/domain";

import type { Db } from "../../db/client";
import { badRequest } from "../../lib/errors";
import { type CustomerAnswers, type MerchantAnswers, surveyResponses } from "./schema";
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
