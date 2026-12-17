"use server";

import { errorToFormState, type FormState, formValues, optionalInt } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

/** Cupo diario de lecturas de carta (ADR 0075). */
export async function saveAiSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const reads = optionalInt(formData, "menuReadsPerDay");
  if (reads === undefined || Number.isNaN(reads) || reads < 0 || reads > 200) {
    return { message: "Revisá los campos marcados.", fieldErrors: { menuReadsPerDay: "Entre 0 y 200." }, values };
  }
  try {
    await adminCall((api) => api.PUT("/v1/admin/ai/settings", { body: { menuReadsPerDay: reads } }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/metrics");
  return { saved: true };
}
