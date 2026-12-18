"use server";

import { errorToFormState, type FormState, formValues, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { adminCall } from "@/lib/api";

const EMPTY = { orders: [], merchants: [], couriers: [], customers: [] };

/** Búsqueda rápida (Ctrl+K): pedidos, comercios, repartidores y clientes, hasta 5 de cada uno. */
export async function quickSearch(q: string) {
  const query = q.trim().slice(0, 80);
  if (query.length < 2) return EMPTY;
  return adminCall((api) => api.GET("/v1/admin/search", { params: { query: { q: query } } }));
}

/** Voyya cancela un pedido en curso a pedido del comercio (ADR 0038), desde el detalle. */
export async function cancelOrder(orderId: string, merchantId: string, code: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const values = formValues(formData);
  try {
    await adminCall((api) => api.POST("/v1/admin/orders/cancel", { body: { merchantId, code, reason: text(formData, "reason") } }));
  } catch (err) {
    return errorToFormState(err, values);
  }
  revalidatePath(`/orders/${orderId}`);
  revalidatePath("/orders");
  revalidatePath("/cancellations");
  return { saved: true };
}
