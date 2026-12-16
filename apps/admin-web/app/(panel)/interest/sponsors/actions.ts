"use server";

import { errorToFormState, type FormState, formValues } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";
import { SITE_URL } from "@/lib/site";

export type SponsorLinkState = FormState & { link?: string };

export async function createLink(_prev: SponsorLinkState, formData: FormData): Promise<SponsorLinkState> {
  const label = String(formData.get("label") ?? "").trim();
  const ordersSince = String(formData.get("ordersSince") ?? "").trim() || null;
  if (label.length < 2) return { values: formValues(formData), fieldErrors: { label: "Escribí para quién es." } };
  try {
    const { token } = await adminCall((api) =>
      api.POST("/v1/admin/sponsor-links", { body: { label, expiresInDays: Number(formData.get("expiresInDays")), ordersSince, includesPlan: formData.get("includesPlan") === "on" } }),
    );
    revalidatePath("/interest/sponsors");
    return { link: `${SITE_URL}/informe#t=${token}` };
  } catch (error) {
    return errorToFormState(error, formValues(formData));
  }
}

export async function revokeLink(id: string): Promise<{ error: string | null }> {
  try {
    await adminCall((api) => api.DELETE("/v1/admin/sponsor-links/{id}", { params: { path: { id } } }));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No pudimos cerrar el link." };
  }
  revalidatePath("/interest/sponsors");
  return { error: null };
}
