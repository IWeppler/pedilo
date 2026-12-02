"use server";

import { errorToFormState, type FormState } from "@pedilo/web-utils";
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
