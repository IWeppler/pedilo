"use server";

import type { OrderStatus } from "@pedilo/api-client";
import { errorToFormState, type FormState, formValues, optionalText, parsePesosToMinor, text } from "@pedilo/web-utils";
import { revalidatePath } from "next/cache";

import { merchantCall } from "@/lib/api";

/** `version`: hasta qué cambio ya trae dibujado la respuesta (ver `createRefreshGate`). */
type BoardResult = FormState & { version?: string };

/**
 * El tablero vuelve actualizado en la misma respuesta. La versión se lee antes de dibujarlo: si
 * algo cambia en el medio, el próximo pulso trae otra y se recarga.
 */
async function refreshBoard(merchantId: string): Promise<{ version?: string }> {
  const pulse = await merchantCall((api) =>
    api.GET("/v1/merchants/{merchantId}/orders/pulse", { params: { path: { merchantId } } }),
  ).catch(() => null); // sin versión, el tablero se recarga una vez de más y nada se pierde
  revalidatePath(`/m/${merchantId}/orders`);
  return pulse ? { version: pulse.version } : {};
}

const boardSaved = async (merchantId: string): Promise<BoardResult> => ({ saved: true, ...(await refreshBoard(merchantId)) });

/** Cambio de estado de un pedido. Las reglas las aplica la API (merchantOrderActions). */
export async function transitionOrder(
  merchantId: string,
  orderId: string,
  to: OrderStatus,
  _prev: FormState,
  formData: FormData,
): Promise<BoardResult> {
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/orders/{orderId}/transition", {
        params: { path: { merchantId, orderId } },
        body: { to, reason: optionalText(formData, "reason") ?? null },
      }),
    );
  } catch (err) {
    return errorToFormState(err, formValues(formData));
  }
  return boardSaved(merchantId);
}

/** El comercio confirma que cobró el efectivo o que le llegó la transferencia (ADR 0011). */
export async function confirmPayment(merchantId: string, orderId: string): Promise<BoardResult> {
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/orders/{orderId}/payment/confirm", { params: { path: { merchantId, orderId } } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  return boardSaved(merchantId);
}

export async function reportPaymentDifference(merchantId: string, orderId: string, _prev: FormState, data: FormData): Promise<BoardResult> {
  const collectedMinor = parsePesosToMinor(text(data, "collected"));
  const reason = text(data, "reason").trim();
  if (collectedMinor == null || collectedMinor < 0 || !reason) return { message: "Completá el monto recibido y el motivo." };
  try {
    await merchantCall((api) => api.POST("/v1/merchants/{merchantId}/orders/{orderId}/payment/difference", {
      params: { path: { merchantId, orderId } },
      body: { collectedMinor, reason },
    }));
  } catch (err) {
    return errorToFormState(err, formValues(data));
  }
  return { saved: true };
}

// --- Reparto con repartidores de Voyya (ADR 0014) ---

function feeFrom(formData: FormData): number | null {
  const fee = parsePesosToMinor(text(formData, "fee"));
  return fee === undefined || !Number.isSafeInteger(fee) || fee < 0 ? null : fee;
}

export async function requestDispatch(merchantId: string, orderId: string, _prev: FormState, formData: FormData): Promise<BoardResult> {
  const feeMinor = feeFrom(formData);
  if (feeMinor === null) return { message: "Monto inválido" };
  if (feeMinor === 0) return { message: "Poné cuánto le pagás al repartidor" };
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/orders/{orderId}/delivery", {
        params: { path: { merchantId, orderId } },
        body: { feeMinor, requirePin: formData.get("requirePin") === "on" },
      }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  return boardSaved(merchantId);
}

export async function reofferDispatch(merchantId: string, deliveryId: string, _prev: FormState, formData: FormData): Promise<BoardResult> {
  const feeMinor = feeFrom(formData);
  if (feeMinor === null) return { message: "Monto inválido" };
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/deliveries/{deliveryId}/reoffer", { params: { path: { merchantId, deliveryId } }, body: { feeMinor } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  return boardSaved(merchantId);
}

/**
 * Cancelar la búsqueda de repartidor. Con `departOrderId` («Lo llevo yo» con el pedido listo),
 * además lo marca como salido: el comercio no tiene que tocar «Salió el envío» después.
 */
export async function cancelDispatch(merchantId: string, deliveryId: string, _prev: FormState, formData: FormData): Promise<BoardResult> {
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/deliveries/{deliveryId}/cancel", {
        params: { path: { merchantId, deliveryId } },
        body: { reason: text(formData, "reason") },
      }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  const departOrderId = optionalText(formData, "departOrderId");
  if (departOrderId) {
    try {
      await merchantCall((api) =>
        api.POST("/v1/merchants/{merchantId}/orders/{orderId}/transition", {
          params: { path: { merchantId, orderId: departOrderId } },
          body: { to: "PICKED_UP_BY_COURIER", reason: null },
        }),
      );
    } catch {
      revalidatePath(`/m/${merchantId}/orders`);
      return { message: "Cancelamos la búsqueda, pero no pudimos marcarlo como salido. Tocá «Ya salió (lo llevo yo)»." };
    }
  }
  return boardSaved(merchantId);
}

/** Desbloquear el PIN de entrega (demasiados intentos del repartidor). */
export async function resetDispatchPin(merchantId: string, deliveryId: string): Promise<BoardResult> {
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/deliveries/{deliveryId}/reset-pin", { params: { path: { merchantId, deliveryId } } }),
    );
  } catch (err) {
    return errorToFormState(err, {});
  }
  return boardSaved(merchantId);
}

/** Marca pedidos como vistos (apaga la alarma). Lo llama el aviso de pedidos nuevos. */
export async function acknowledgeOrders(merchantId: string, orderIds: string[]): Promise<{ ok: boolean; version?: string }> {
  if (orderIds.length === 0) return { ok: true };
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/orders/ack", { params: { path: { merchantId } }, body: { orderIds } }),
    );
  } catch {
    return { ok: false };
  }
  return { ok: true, ...(await refreshBoard(merchantId)) };
}

/** El comercio califica al repartidor de un reparto terminado (ADR 0044). */
export async function rateCourier(merchantId: string, deliveryId: string, _prev: FormState, formData: FormData): Promise<BoardResult> {
  const stars = Number(text(formData, "stars"));
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return { message: "Elegí de 1 a 5 estrellas" };
  try {
    await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/deliveries/{deliveryId}/courier-rating", {
        params: { path: { merchantId, deliveryId } },
        body: { stars, comment: optionalText(formData, "comment") ?? null },
      }),
    );
  } catch (err) {
    return errorToFormState(err, formValues(formData));
  }
  return boardSaved(merchantId);
}

export type OrderChat = Awaited<ReturnType<typeof readChat>>;
const readChat = (merchantId: string, orderId: string) =>
  merchantCall((api) => api.GET("/v1/merchants/{merchantId}/orders/{orderId}/chat", { params: { path: { merchantId, orderId } } }));

/** Chat con el cliente (ADR 0058): leerlo lo marca como leído. */
export async function getOrderChat(merchantId: string, orderId: string): Promise<{ chat: OrderChat } | { error: string }> {
  try {
    return { chat: await readChat(merchantId, orderId) };
  } catch (err) {
    return { error: errorToFormState(err, {}).message ?? "No pudimos abrir la conversación" };
  }
}

export async function sendOrderChat(merchantId: string, orderId: string, body: string): Promise<{ chat: OrderChat } | { error: string }> {
  try {
    const chat = await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/orders/{orderId}/chat", { params: { path: { merchantId, orderId } }, body: { body } }),
    );
    return { chat };
  } catch (err) {
    return { error: errorToFormState(err, {}).message ?? "No se pudo mandar" };
  }
}
