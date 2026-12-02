"use server";

import { checkbox, errorToFormState, type FormState, formValues, optionalInt, optionalMoney, optionalText, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { adminCall } from "@/lib/api";
import { localInputToIso } from "@/lib/datetime";

type Kind = "AUTO" | "COUPON" | "WELCOME";
type Benefit = "PERCENT" | "FIXED" | "FREE_DELIVERY";

/**
 * Crea o edita una promo de Pedilo (ADR 0047). Montos en pesos y fechas en hora de Argentina.
 * Sin ciudades o comercios marcados = vale en todas / todos.
 */
export async function savePlatformPromotion(id: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const kindRaw = text(formData, "kind");
  const kind: Kind = kindRaw === "COUPON" || kindRaw === "WELCOME" ? kindRaw : "AUTO";
  const benefitRaw = text(formData, "benefit");
  const benefit: Benefit = benefitRaw === "FIXED" || benefitRaw === "FREE_DELIVERY" ? benefitRaw : "PERCENT";
  const value = benefit === "PERCENT" ? optionalInt(formData, "percent") : benefit === "FIXED" ? optionalMoney(formData, "amount") : 0;
  const minSubtotal = optionalMoney(formData, "minSubtotal");
  const maxDiscount = benefit === "PERCENT" ? optionalMoney(formData, "maxDiscount") : undefined;
  const cityIds = formData.getAll("cityIds").map(String);
  const merchantIds = formData.getAll("merchantIds").map(String);

  const fieldErrors: Record<string, string> = {};
  if (value === undefined || Number.isNaN(value)) fieldErrors[benefit === "PERCENT" ? "percent" : "amount"] = "Poné cuánto descuenta.";
  if (minSubtotal !== undefined && Number.isNaN(minSubtotal)) fieldErrors.minSubtotal = "Monto inválido.";
  if (maxDiscount !== undefined && Number.isNaN(maxDiscount)) fieldErrors.maxDiscount = "Monto inválido.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };

  const body = {
    kind,
    code: kind === "COUPON" ? (optionalText(formData, "code") ?? "") : null,
    title: text(formData, "title"),
    benefit,
    value: value!,
    minSubtotalMinor: minSubtotal ?? 0,
    maxDiscountMinor: maxDiscount ?? null,
    cityIds: cityIds.length ? cityIds : null,
    merchantIds: merchantIds.length ? merchantIds : null,
    startsAt: localInputToIso(optionalText(formData, "startsAt")),
    endsAt: localInputToIso(optionalText(formData, "endsAt")),
    maxRedemptions: optionalInt(formData, "maxRedemptions") ?? null,
    ...(kind === "AUTO" && { perCustomerLimit: optionalInt(formData, "perCustomerLimit") ?? null }),
    active: checkbox(formData, "active"),
  };

  try {
    await adminCall((api) =>
      id
        ? api.PUT("/v1/admin/platform-promotions/{promotionId}", { params: { path: { promotionId: id } }, body })
        : api.POST("/v1/admin/platform-promotions", { body }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/promotions");
  redirect("/promotions");
}
