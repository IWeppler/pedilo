"use server";

import { errorToFormState, type FormState, formValues, optionalInt, optionalMoney, optionalText } from "@pedilo/web-utils";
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

/** Moderación de la imagen propia de una oferta (ADR 0103). No se cobra: solo se aprueba o se rechaza. */
export async function approvePromoImage(promotionId: string): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/promotion-images/{promotionId}/approve", { params: { path: { promotionId } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/ads");
  return { saved: true };
}

export async function rejectPromoImage(promotionId: string, reason: string): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/promotion-images/{promotionId}/reject", { params: { path: { promotionId } }, body: { reason } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/ads");
  return { saved: true };
}

/** Tarifa por día y cupo por ciudad de banners (ADR 0048) y destacados (ADR 0073). */
export async function saveAdSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const daily = optionalMoney(formData, "dailyPrice");
  const max = optionalInt(formData, "maxPerCity");
  const featuredDaily = optionalMoney(formData, "featuredDailyPrice");
  const maxFeatured = optionalInt(formData, "maxFeaturedPerCity");
  const fieldErrors: Record<string, string> = {};
  if (daily === undefined || Number.isNaN(daily)) fieldErrors.dailyPrice = "Poné el precio por día.";
  if (max === undefined || Number.isNaN(max) || max < 1 || max > 50) fieldErrors.maxPerCity = "Entre 1 y 50.";
  if (featuredDaily === undefined || Number.isNaN(featuredDaily)) fieldErrors.featuredDailyPrice = "Poné el precio por día.";
  if (maxFeatured === undefined || Number.isNaN(maxFeatured) || maxFeatured < 1 || maxFeatured > 5) fieldErrors.maxFeaturedPerCity = "Entre 1 y 5.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };
  try {
    await adminCall((api) =>
      api.PUT("/v1/admin/ads/settings", {
        body: { bannerDailyMinor: daily!, maxBannersPerCity: max!, featuredDailyMinor: featuredDaily!, maxFeaturedPerCity: maxFeatured! },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/ads");
  return { saved: true };
}

/** Destacar un comercio en la lista de su ciudad (ADR 0073). Se cobra al guardarlo. */
export async function createFeatured(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const merchantId = optionalText(formData, "merchantId");
  const cityId = optionalText(formData, "cityId");
  const startsOn = optionalText(formData, "startsOn");
  const days = optionalInt(formData, "days");
  const fieldErrors: Record<string, string> = {};
  if (!merchantId) fieldErrors.merchantId = "Elegí el comercio.";
  if (!cityId) fieldErrors.cityId = "Elegí la ciudad.";
  if (!startsOn || !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) fieldErrors.startsOn = "Elegí desde cuándo.";
  if (days === undefined || Number.isNaN(days) || days < 1 || days > 90) fieldErrors.days = "Entre 1 y 90.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };
  try {
    await adminCall((api) =>
      // Desde las 0 h de ese día, hora de Argentina.
      api.POST("/v1/admin/featured", { body: { merchantId: merchantId!, cityId: cityId!, startsAt: `${startsOn}T00:00:00-03:00`, days: days! } }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/ads");
  return { saved: true };
}

/** Sacar un destacado de la lista. No devuelve el cobro. */
export async function cancelFeatured(id: string): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/featured/{id}/cancel", { params: { path: { id } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/ads");
  return { saved: true };
}
