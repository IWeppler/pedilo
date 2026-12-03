"use server";

import { errorToFormState, type FormState, formValues, optionalText, parsePesosToMinor, text } from "@pedilo/web-utils";
import { ApiError } from "@pedilo/api-client";
import { revalidatePath } from "next/cache";

import { merchantCall } from "@/lib/api";

export async function recordCourierPayment(merchantId: string, courierId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const amountMinor = parsePesosToMinor(text(formData, "amount"));
  if (amountMinor === undefined || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) return { message: "Monto inválido", values };
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/courier-balances/{courierId}/payments", {
        params: { path: { merchantId, courierId } },
        body: {
          direction: text(formData, "direction") === "FROM_COURIER" ? "FROM_COURIER" : "TO_COURIER",
          amountMinor,
          note: optionalText(formData, "note") ?? null,
        },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(`/m/${merchantId}/couriers`);
  return { saved: true };
}

/** Suma un repartidor al equipo por su teléfono (ADR 0052). */
export async function addTeamCourier(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const phone = text(formData, "phone");
  if (phone.replace(/\D/g, "").length < 8) return { message: "Escribí el teléfono completo, con la característica.", values };
  try {
    await merchantCall((api) => api.POST("/v1/merchants/{merchantId}/couriers", { params: { path: { merchantId } }, body: { phone } }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(`/m/${merchantId}/couriers`);
  return { saved: true };
}

/** Devuelve el error para mostrar, o null si salió bien. */
export async function removeTeamCourier(merchantId: string, courierId: string): Promise<string | null> {
  try {
    await merchantCall((api) =>
      api.DELETE("/v1/merchants/{merchantId}/couriers/{courierId}", { params: { path: { merchantId, courierId } } }),
    );
  } catch (err) {
    if (err instanceof ApiError && !err.isUnauthorized && !err.isForbidden) return err.message;
    throw err;
  }
  revalidatePath(`/m/${merchantId}/couriers`);
  return null;
}
