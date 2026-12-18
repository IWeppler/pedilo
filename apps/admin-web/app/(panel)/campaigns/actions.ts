"use server";

import { checkbox, errorToFormState, type FormState, formValues, optionalInt, optionalText, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { adminCall, adminUpload } from "@/lib/api";
import { localInputToIso } from "@/lib/datetime";

/** "17:30" → minutos del día. Vacío → null. "24:00" vale como fin de día. */
function toMinute(value: string | undefined): number | null | typeof NaN {
  if (!value) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!m) return NaN;
  const minute = Number(m[1]) * 60 + Number(m[2]);
  return minute >= 0 && minute <= 1440 ? minute : NaN;
}

/** Crea o edita una campaña del inicio (ADR 0104). Fechas en hora de Argentina. */
export async function saveCampaign(id: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const fieldErrors: Record<string, string> = {};
  const startsAt = localInputToIso(optionalText(formData, "startsAt"));
  const endsAt = localInputToIso(optionalText(formData, "endsAt"));
  if (!startsAt) fieldErrors.startsAt = "Poné cuándo empieza.";
  if (!endsAt) fieldErrors.endsAt = "Poné cuándo termina.";
  const allDay = checkbox(formData, "allDay");
  const from = allDay ? null : toMinute(optionalText(formData, "dailyFrom"));
  const to = allDay ? null : toMinute(optionalText(formData, "dailyTo"));
  if (Number.isNaN(from)) fieldErrors.dailyFrom = "Hora inválida.";
  if (Number.isNaN(to)) fieldErrors.dailyTo = "Hora inválida.";
  if (!allDay && (from == null) !== (to == null)) fieldErrors.dailyTo = "Poné desde y hasta, o marcá «Todo el día».";
  const priority = optionalInt(formData, "priority");
  if (priority !== undefined && Number.isNaN(priority)) fieldErrors.priority = "Número inválido.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };

  const body = {
    cityId: text(formData, "cityId"),
    name: text(formData, "name"),
    title: text(formData, "title"),
    subtitle: optionalText(formData, "subtitle") ?? null,
    startsAt: startsAt!,
    endsAt: endsAt!,
    dailyFromMinute: from,
    // El fin del día se guarda como 23:59 para que «hasta las 24» no se confunda con «sin franja».
    dailyToMinute: to === 1440 ? 1439 : to,
    weekdays: formData.getAll("weekdays").map(Number),
    priority: priority ?? 0,
    sponsorName: optionalText(formData, "sponsorName") ?? null,
    productIds: formData.getAll("productIds").map(String),
    merchantIds: formData.getAll("merchantIds").map(String),
    foodTypeIds: formData.getAll("foodTypeIds").map(String),
  };
  let saved: { id: string };
  try {
    saved = await adminCall((api) =>
      id ? api.PUT("/v1/admin/campaigns/{campaignId}", { params: { path: { campaignId: id } }, body }) : api.POST("/v1/admin/campaigns", { body }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/campaigns");
  // Recién creada: a su página, para subir la imagen.
  redirect(id ? "/campaigns" : `/campaigns/${saved.id}`);
}

export async function setCampaignPaused(id: string, paused: boolean): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/campaigns/{campaignId}/pause", { params: { path: { campaignId: id } }, body: { paused } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/campaigns");
  return { saved: true };
}

export async function deleteCampaign(id: string): Promise<FormState> {
  try {
    await adminCall((api) => api.DELETE("/v1/admin/campaigns/{campaignId}", { params: { path: { campaignId: id } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/campaigns");
  redirect("/campaigns");
}

export async function uploadCampaignImage(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { message: "Elegí una imagen.", fieldErrors: { file: "Elegí una imagen." } };
  const focusY = Math.round(Number(formData.get("focusY") ?? 50));
  try {
    await adminUpload(`/v1/admin/campaigns/${id}/image?focusX=50&focusY=${Number.isFinite(focusY) ? focusY : 50}`, file);
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`/campaigns/${id}`);
  revalidatePath("/campaigns");
  return { saved: true };
}

export async function removeCampaignImage(id: string): Promise<FormState> {
  try {
    await adminCall((api) => api.DELETE("/v1/admin/campaigns/{campaignId}/image", { params: { path: { campaignId: id } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`/campaigns/${id}`);
  return { saved: true };
}

export type PickedProduct = { productId: string; name: string; priceMinor: number; imageUrl: string | null; merchantName: string };

/** Productos de la ciudad para elegir a mano. */
export async function searchCampaignProducts(cityId: string, q: string): Promise<PickedProduct[]> {
  if (!cityId || q.trim().length < 2) return [];
  const rows = await adminCall((api) => api.GET("/v1/admin/campaign-products", { params: { query: { cityId, q: q.trim() } } }));
  return rows.map((r) => ({ productId: r.productId, name: r.name, priceMinor: r.priceMinor, imageUrl: r.imageUrl, merchantName: r.merchant.name }));
}

/** Tipos de comida de un momento del día. */
export async function saveDaypart(key: "BREAKFAST" | "LUNCH" | "SNACK" | "DINNER", _prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await adminCall((api) =>
      api.PUT("/v1/admin/home-dayparts/{key}", { params: { path: { key } }, body: { foodTypeIds: formData.getAll("foodTypeIds").map(String) } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/campaigns");
  return { saved: true };
}
