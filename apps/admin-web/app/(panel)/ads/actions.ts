"use server";

import { errorToFormState, type FormState, formValues, optionalInt, optionalMoney } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

/** Moderación de banners (ADR 0048). Aprobar carga el cobro en la liquidación del comercio. */
export async function approveBanner(bannerId: string): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/banners/{bannerId}/approve", { params: { path: { bannerId } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/ads");
  return { saved: true };
}

export async function rejectBanner(bannerId: string, reason: string): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/banners/{bannerId}/reject", { params: { path: { bannerId } }, body: { reason } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/ads");
  return { saved: true };
}

/** Tarifa por día y cupo por ciudad (ADR 0048). */
export async function saveAdSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const daily = optionalMoney(formData, "dailyPrice");
  const max = optionalInt(formData, "maxPerCity");
  const fieldErrors: Record<string, string> = {};
  if (daily === undefined || Number.isNaN(daily)) fieldErrors.dailyPrice = "Poné el precio por día.";
  if (max === undefined || Number.isNaN(max) || max < 1 || max > 50) fieldErrors.maxPerCity = "Entre 1 y 50.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };
  try {
    await adminCall((api) => api.PUT("/v1/admin/ads/settings", { body: { bannerDailyMinor: daily!, maxBannersPerCity: max! } }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/ads");
  return { saved: true };
}
