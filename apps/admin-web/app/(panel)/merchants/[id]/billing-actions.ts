"use server";

import type { PlanCode } from "@pedilo/api-client";
import { errorToFormState, type FormState, formValues, optionalMoney, optionalText, parsePesosToMinor, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

/** La deuda se ve en la lista, en la ficha y en cada liquidación. */
const refresh = () => revalidatePath("/merchants", "layout");

/** Eximir (o no) al comercio de la pausa por mora (ADR 0068). */
export async function setPauseExempt(merchantId: string, exempt: boolean): Promise<FormState> {
  try {
    await adminCall((api) =>
      api.PUT("/v1/admin/merchants/{merchantId}/billing-pause-exempt", { params: { path: { merchantId } }, body: { exempt } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  refresh();
  return { saved: true };
}

/** Cambiar el plan del comercio desde ahora (ADR 0012). */
export async function changePlan(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await adminCall((api) =>
      api.PUT("/v1/admin/merchants/{merchantId}/plan", {
        params: { path: { merchantId } },
        body: { plan: text(formData, "plan") as PlanCode, reason: optionalText(formData, "reason") ?? null },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  refresh();
  return { saved: true };
}

/** Ajuste manual del saldo: «Crédito» resta deuda, «Cargo» la suma. Monto en pesos. */
export async function addAdjustment(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const amount = parsePesosToMinor(text(formData, "amount"));
  if (amount === undefined || !Number.isSafeInteger(amount) || amount <= 0) {
    return { message: "Revisá los campos marcados.", fieldErrors: { amount: "Monto inválido" }, values };
  }
  const sign = formData.get("direction") === "credit" ? -1 : 1;
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/merchants/{merchantId}/commission-adjustments", {
        params: { path: { merchantId } },
        body: { amountMinor: sign * amount, description: text(formData, "description") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  refresh();
  return { saved: true };
}

/** Cierra la última semana a mano (el worker lo hace solo los lunes). */
export async function closeWeek(): Promise<FormState> {
  let created: number;
  try {
    ({ created } = await adminCall((api) => api.POST("/v1/admin/settlements/close")));
  } catch (err) {
    return errorToFormState(err, {});
  }
  refresh();
  return { saved: true, message: created === 0 ? "No había nada nuevo para liquidar." : created === 1 ? "Se emitió 1 liquidación." : `Se emitieron ${created} liquidaciones.` };
}

/** Registra un pago del comercio contra una liquidación (monto en pesos). */
export async function recordSettlementPayment(settlementId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const amount = parsePesosToMinor(text(formData, "amount"));
  if (amount === undefined || !Number.isSafeInteger(amount) || amount <= 0) {
    return { message: "Revisá los campos marcados.", fieldErrors: { amount: "Monto inválido" }, values };
  }
  const paidOn = optionalText(formData, "paidOn");
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/settlements/{settlementId}/payments", {
        params: { path: { settlementId } },
        body: {
          amountMinor: amount,
          method: text(formData, "method") as "TRANSFER" | "CASH" | "OTHER",
          reference: optionalText(formData, "reference") ?? null,
          // Fecha sin hora: mediodía en Argentina, para que no cambie de día por la zona horaria.
          ...(paidOn && { paidAt: `${paidOn}T12:00:00-03:00` }),
        },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  refresh();
  return { saved: true };
}

/** Acuerdo de la cuota mensual. Sin importe, usa la tarifa general. */
export async function saveSubscriptionTerms(merchantId: string, _prev: FormState, data: FormData): Promise<FormState> {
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
  refresh();
  return { saved: true };
}

export async function recordFeePayment(merchantId: string, month: string, id: string, _prev: FormState, data: FormData): Promise<FormState> {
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
  refresh();
  return { saved: true };
}
