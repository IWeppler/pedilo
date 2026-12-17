"use server";

import { STAGE_DECISION_LABELS, type StageDecisionKind } from "@pedilo/domain";
import { errorToFormState, type FormState, formValues } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

/** Avanzar, extender o frenar la etapa actual. La API acomoda las fechas. */
export async function decideStage(index: number, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const decision = values.decision ?? "";
  const reason = (values.reason ?? "").trim();
  if (!(decision in STAGE_DECISION_LABELS)) return { values, fieldErrors: { decision: "Elegí qué hacer." } };
  if (reason.length < 3) return { values, fieldErrors: { reason: "Contá por qué." } };
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/launch-plan/stages/{index}/decision", {
        params: { path: { index } },
        body: { decision: decision as StageDecisionKind, reason, date: values.date || null },
      }),
    );
  } catch (error) {
    return errorToFormState(error, values);
  }
  revalidatePath("/stages", "layout");
  return { saved: true };
}
