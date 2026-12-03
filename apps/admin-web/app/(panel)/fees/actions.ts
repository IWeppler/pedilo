"use server";

import { errorToFormState, type FormState, formValues, optionalMoney } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

/** "2027-03-01" → inicio de ese día en Argentina (UTC−3, sin horario de verano). */
function startOfDayAR(day: string): string {
  return new Date(`${day}T00:00:00-03:00`).toISOString();
}

/** Tarifa de servicio (ADR 0049): monto y desde qué día se cobra. Sin fecha, no se cobra. */
export async function saveServiceFee(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const amount = optionalMoney(formData, "amount");
  const day = String(formData.get("startsOn") ?? "").trim();
  const fieldErrors: Record<string, string> = {};
  if (amount === undefined || Number.isNaN(amount)) fieldErrors.amount = "Poné el monto por pedido.";
  else if (amount > 10_000_000) fieldErrors.amount = "Hasta $100.000 por pedido.";
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) fieldErrors.startsOn = "Elegí una fecha válida.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };
  try {
    await adminCall((api) => api.PUT("/v1/admin/service-fee", { body: { amountMinor: amount!, startsAt: day ? startOfDayAR(day) : null } }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/fees");
  return { saved: true };
}
