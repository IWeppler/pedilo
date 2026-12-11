"use server";

import { errorToFormState, type FormState, formValues, optionalMoney } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

export async function saveTerms(merchantId: string, _prev: FormState, data: FormData): Promise<FormState> {
  const amount = optionalMoney(data, "amount");
  const values = formValues(data);
  if (amount !== undefined && (!Number.isSafeInteger(amount) || amount < 0)) {
    return { message: "Ingresá un importe válido.", values };
  }
  try {
    await adminCall((api) => api.PUT("/v1/admin/merchants/{merchantId}/subscription", {
      params: { path: { merchantId } }, body: { amountMinor: amount ?? null },
    }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/subscriptions");
  return { saved: true };
}

export async function recordPayment(merchantId: string, month: string, id: string, _prev: FormState, data: FormData): Promise<FormState> {
  const amount = optionalMoney(data, "amount");
  const reference = String(data.get("reference") ?? "").trim();
  const values = formValues(data);
  if (amount === undefined || !Number.isSafeInteger(amount) || amount <= 0) return { message: "Ingresá el monto recibido.", values };
  try {
    await adminCall((api) => api.POST("/v1/admin/merchants/{merchantId}/subscription/payments", {
      params: { path: { merchantId } }, body: { id, month, amountMinor: amount, ...(reference && { reference }) },
    }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/subscriptions");
  return { saved: true };
}
