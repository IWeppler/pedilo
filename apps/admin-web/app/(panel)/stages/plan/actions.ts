"use server";

import { EXPENSE_CATEGORY_LABELS, type ExpenseCategory, type LaunchPlan, PAID_BY_LABELS, type PaidBy } from "@pedilo/domain";
import { errorToFormState, type FormState, formValues, optionalMoney } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

const message = (error: unknown, fallback: string) => ({ error: error instanceof Error ? error.message : fallback });

export async function savePlan(plan: LaunchPlan): Promise<{ error: string | null }> {
  try {
    await adminCall((api) => api.PUT("/v1/admin/launch-plan", { body: plan }));
  } catch (error) {
    return message(error, "No pudimos guardar el plan.");
  }
  revalidatePath("/stages", "layout");
  return { error: null };
}

export async function addExpense(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const amountMinor = optionalMoney(formData, "amount");
  const category = String(formData.get("category"));
  if (!amountMinor || Number.isNaN(amountMinor)) return { values, fieldErrors: { amount: "Escribí el monto." } };
  if (!values.spentOn) return { values, fieldErrors: { spentOn: "Elegí la fecha." } };
  if (!(category in EXPENSE_CATEGORY_LABELS)) return { values, fieldErrors: { category: "Elegí en qué se gastó." } };
  if (!((values.paidBy ?? "") in PAID_BY_LABELS)) return { values, fieldErrors: { paidBy: "Elegí quién lo pagó." } };
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/launch-expenses", {
        body: { spentOn: values.spentOn!, category: category as ExpenseCategory, amountMinor, note: (values.note ?? "").trim(), paidBy: values.paidBy as PaidBy },
      }),
    );
  } catch (error) {
    return errorToFormState(error, values);
  }
  revalidatePath("/stages", "layout");
  return { saved: true };
}

export async function deleteExpense(id: string): Promise<{ error: string | null }> {
  try {
    await adminCall((api) => api.DELETE("/v1/admin/launch-expenses/{id}", { params: { path: { id } } }));
  } catch (error) {
    return message(error, "No pudimos borrar el gasto.");
  }
  revalidatePath("/stages", "layout");
  return { error: null };
}
