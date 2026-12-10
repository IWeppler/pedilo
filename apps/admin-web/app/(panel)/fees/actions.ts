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
  const mode = formData.get("mode");
  const day = String(formData.get("startsOn") ?? "").trim();
  const fieldErrors: Record<string, string> = {};
  if (amount === undefined || Number.isNaN(amount)) fieldErrors.amount = "Poné el monto por pedido.";
  else if (amount > 10_000_000) fieldErrors.amount = "Hasta $100.000 por pedido.";
  else if (amount === 0 && mode !== "off") fieldErrors.amount = "El monto tiene que ser mayor que cero para activar el cargo.";
  if (mode === "scheduled" && (!/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) {
    fieldErrors.startsOn = "Elegí una fecha válida.";
  }
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };
  try {
    const startsAt = mode === "on" ? new Date().toISOString() : mode === "scheduled" ? startOfDayAR(day) : null;
    await adminCall((api) => api.PUT("/v1/admin/service-fee", { body: { amountMinor: amount!, startsAt } }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/fees");
  return { saved: true };
}

/** Recargo del envío por lluvia o demanda (ADR 0053): porcentaje y por cuántas horas. */
export async function saveSurcharge(cityId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const percent = Number(formData.get("percent"));
  const hours = Number(formData.get("hours"));
  const reason = formData.get("reason") === "DEMAND" ? "DEMAND" : "RAIN";
  const fieldErrors: Record<string, string> = {};
  if (!Number.isInteger(percent) || percent < 1 || percent > 200) fieldErrors.percent = "Entre 1 y 200 %.";
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) fieldErrors.hours = "Elegí por cuánto tiempo.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };
  const endsAt = new Date(Date.now() + hours * 3_600_000).toISOString();
  try {
    await adminCall((api) =>
      api.PUT("/v1/admin/cities/{id}/delivery-surcharge", { params: { path: { id: cityId } }, body: { percent, reason, endsAt } }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/fees");
  return { saved: true };
}

export async function clearSurcharge(cityId: string): Promise<void> {
  await adminCall((api) => api.DELETE("/v1/admin/cities/{id}/delivery-surcharge", { params: { path: { id: cityId } } }));
  revalidatePath("/fees");
}
