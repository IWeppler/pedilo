"use server";

import type { Promotion } from "@pedilo/api-client";
import { checkbox, errorToFormState, type FormState, formValues, optionalInt, optionalMoney, optionalText, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { merchantCall, merchantUpload } from "@/lib/api";
import { localInputToIso } from "@/lib/datetime";

const list = (merchantId: string) => `/m/${merchantId}/promotions`;

/**
 * Crea o edita una promoción (ADR 0030). Los montos se tipean en pesos; las fechas, en hora de
 * Argentina. Vacío en «hasta», cupo o mínimo = sin límite.
 */
export async function savePromotion(merchantId: string, promotionId: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  const kind = text(formData, "kind") === "COUPON" ? "COUPON" : "OFFER";
  const type = text(formData, "discountType");
  const discountType = type === "FIXED" ? "FIXED" : type === "NXM" ? "NXM" : type === "FREE_DELIVERY" ? "FREE_DELIVERY" : "PERCENT";
  // Envío gratis: sin monto ni productos (vale para todo el pedido con envío).
  const freeDelivery = discountType === "FREE_DELIVERY";
  const value = freeDelivery
    ? 0
    : discountType === "PERCENT"
      ? optionalInt(formData, "percent")
      : discountType === "NXM"
        ? optionalInt(formData, "buyQuantity")
        : optionalMoney(formData, "amount");
  const payQuantity = discountType === "NXM" ? optionalInt(formData, "payQuantity") : undefined;
  const minSubtotal = optionalMoney(formData, "minSubtotal");
  const maxDiscount = discountType === "PERCENT" ? optionalMoney(formData, "maxDiscount") : undefined;
  const scope = text(formData, "scope");
  const productIds = !freeDelivery && scope === "PRODUCTS" ? formData.getAll("productIds").map(String) : null;

  const fieldErrors: Record<string, string> = {};
  if (value === undefined || Number.isNaN(value)) {
    fieldErrors[discountType === "PERCENT" ? "percent" : discountType === "NXM" ? "buyQuantity" : "amount"] = "Poné cuánto descuenta.";
  }
  if (discountType === "NXM" && (payQuantity === undefined || Number.isNaN(payQuantity))) fieldErrors.payQuantity = "Poné cuántas paga.";
  if (minSubtotal !== undefined && Number.isNaN(minSubtotal)) fieldErrors.minSubtotal = "Monto inválido.";
  if (maxDiscount !== undefined && Number.isNaN(maxDiscount)) fieldErrors.maxDiscount = "Monto inválido.";
  if (productIds && productIds.length === 0) fieldErrors.productIds = "Elegí al menos un producto.";
  if (Object.keys(fieldErrors).length > 0) return { message: "Revisá los campos marcados.", fieldErrors, values };

  const body = {
    kind,
    code: kind === "COUPON" ? (optionalText(formData, "code") ?? "") : null,
    title: text(formData, "title"),
    discountType,
    value: value!,
    payQuantity: payQuantity ?? null,
    productIds,
    minSubtotalMinor: minSubtotal ?? 0,
    maxDiscountMinor: maxDiscount ?? null,
    startsAt: localInputToIso(optionalText(formData, "startsAt")),
    endsAt: localInputToIso(optionalText(formData, "endsAt")),
    maxRedemptions: optionalInt(formData, "maxRedemptions") ?? null,
    perCustomerLimit: optionalInt(formData, "perCustomerLimit") ?? null,
    active: checkbox(formData, "active"),
  } as const;

  try {
    await merchantCall((api) =>
      promotionId
        ? api.PUT("/v1/merchants/{merchantId}/promotions/{promotionId}", { params: { path: { merchantId, promotionId } }, body })
        : api.POST("/v1/merchants/{merchantId}/promotions", { params: { path: { merchantId } }, body }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(list(merchantId));
  redirect(list(merchantId));
}

/**
 * Sube la imagen propia de una oferta con el encuadre elegido (ADR 0103). Queda en revisión: Voyya
 * la aprueba o la rechaza con un motivo, y recién aprobada se ve en el inicio de la app.
 */
export async function savePromotionImage(merchantId: string, promotionId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { message: "Elegí una imagen.", fieldErrors: { file: "Elegí una imagen." } };
  const focusX = Number(text(formData, "focusX")) || 50;
  const focusY = Number(text(formData, "focusY")) || 50;
  try {
    await merchantUpload<Promotion>(`/v1/merchants/${merchantId}/promotions/${promotionId}/image?focusX=${focusX}&focusY=${focusY}`, file);
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`${list(merchantId)}/${promotionId}`);
  revalidatePath(list(merchantId));
  return { saved: true };
}

export async function removePromotionImage(merchantId: string, promotionId: string): Promise<FormState> {
  try {
    await merchantCall((api) =>
      api.DELETE("/v1/merchants/{merchantId}/promotions/{promotionId}/image", { params: { path: { merchantId, promotionId } } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`${list(merchantId)}/${promotionId}`);
  revalidatePath(list(merchantId));
  return { saved: true };
}
