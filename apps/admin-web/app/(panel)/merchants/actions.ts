"use server";

import { errorToFormState, type FormState, formValues, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { adminCall } from "@/lib/api";

export async function approveMerchant(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/merchants/{id}/approve", { params: { path: { id } } }));
  } catch (err) {
    return errorToFormState(err, formValues(formData));
  }
  revalidatePath("/merchants");
  redirect("/merchants");
}

export async function suspendMerchant(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/merchants/{id}/suspend", { params: { path: { id } }, body: { reason: text(formData, "reason") } }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(`/merchants/${id}`);
  return { saved: true };
}

export async function reactivateMerchant(id: string): Promise<FormState> {
  try {
    await adminCall((api) => api.POST("/v1/admin/merchants/{id}/reactivate", { params: { path: { id } } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`/merchants/${id}`);
  return { saved: true };
}

export async function rejectMerchant(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/merchants/{id}/reject", {
        params: { path: { id } },
        body: { reason: text(formData, "reason") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/merchants");
  redirect("/merchants");
}

/** Advertencia por cancelaciones (ADR 0038). La tercera pausa el local. */
export async function strikeMerchant(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/merchants/{id}/strikes", { params: { path: { id } }, body: { reason: text(formData, "reason") } }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(`/merchants/${id}`);
  revalidatePath("/cancellations");
  return { saved: true };
}

/** Pedilo cancela un pedido en curso a pedido del comercio, por código (ADR 0038). */
export async function cancelMerchantOrder(merchantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await adminCall((api) =>
      api.POST("/v1/admin/orders/cancel", {
        body: { merchantId, code: text(formData, "code"), reason: text(formData, "reason") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath("/cancellations");
  return { saved: true };
}

/** Exigir (o no) Mercado Pago para aparecer en la app (ADR 0071). */
export async function setRequireCardPayment(requireCardPayment: boolean): Promise<FormState> {
  try {
    await adminCall((api) => api.PUT("/v1/admin/merchant-listing-settings", { body: { requireCardPayment } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath("/merchants");
  return { saved: true };
}

/** Dejar (o no) que un comercio aparezca en la app sin Mercado Pago (ADR 0071). */
export async function setHomemade(id: string, homemade: boolean): Promise<FormState> {
  try {
    await adminCall((api) => api.PUT("/v1/admin/merchants/{id}/homemade", { params: { path: { id } }, body: { homemade } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`/merchants/${id}`);
  return { saved: true };
}

export async function setCardPaymentExempt(id: string, exempt: boolean): Promise<FormState> {
  try {
    await adminCall((api) => api.PUT("/v1/admin/merchants/{id}/card-payment-exempt", { params: { path: { id } }, body: { exempt } }));
  } catch (err) {
    return errorToFormState(err, {});
  }
  revalidatePath(`/merchants/${id}`);
  revalidatePath("/merchants");
  return { saved: true };
}
