"use server";

import type { Banner } from "@pedilo/api-client";
import { errorToFormState, type FormState, formValues, optionalText, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { merchantCall, merchantUpload } from "@/lib/api";
import { localInputToIso } from "@/lib/datetime";

const list = (merchantId: string) => `/m/${merchantId}/banners`;

/**
 * Guarda el borrador (o el rechazado) y, si eligió una imagen, la sube con el encuadre elegido
 * (ADR 0048). No lo envía a revisión: eso es un paso aparte desde la lista.
 */
export async function saveBanner(merchantId: string, bannerId: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const startsAt = localInputToIso(optionalText(formData, "startsAt"));
  const endsAt = localInputToIso(optionalText(formData, "endsAt"));
  const fieldErrors: Record<string, string> = {};
  if (!startsAt) fieldErrors.startsAt = "Elegí desde cuándo.";
  if (!endsAt) fieldErrors.endsAt = "Elegí hasta cuándo.";
  const file = formData.get("file");
  const hasFile = file instanceof File && file.size > 0;
  if (!bannerId && !hasFile) fieldErrors.file = "Subí la imagen del banner.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };

  const body = { cityId: text(formData, "cityId"), title: text(formData, "title"), startsAt: startsAt!, endsAt: endsAt! };
  try {
    const saved = await merchantCall((api) =>
      bannerId
        ? api.PUT("/v1/merchants/{merchantId}/banners/{bannerId}", { params: { path: { merchantId, bannerId } }, body })
        : api.POST("/v1/merchants/{merchantId}/banners", { params: { path: { merchantId } }, body }),
    );
    if (hasFile) {
      const focusX = Number(text(formData, "focusX")) || 50;
      const focusY = Number(text(formData, "focusY")) || 50;
      await merchantUpload<Banner>(`/v1/merchants/${merchantId}/banners/${saved.id}/image?focusX=${focusX}&focusY=${focusY}`, file);
    }
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(list(merchantId));
  redirect(list(merchantId));
}

export async function submitBanner(merchantId: string, bannerId: string): Promise<FormState> {
  try {
    await merchantCall((api) => api.POST("/v1/merchants/{merchantId}/banners/{bannerId}/submit", { params: { path: { merchantId, bannerId } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(list(merchantId));
  return { saved: true };
}

export async function pauseBanner(merchantId: string, bannerId: string, paused: boolean): Promise<FormState> {
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/banners/{bannerId}/pause", { params: { path: { merchantId, bannerId } }, body: { paused } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(list(merchantId));
  return { saved: true };
}
