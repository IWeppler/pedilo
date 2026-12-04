"use server";

import { API_URL, merchantCall } from "@/lib/api";

/**
 * Dirección del canal en vivo del tablero (SSE, ADR 0059), con un pase de 2 minutos. El navegador
 * se conecta directo a la API: el token de sesión no sale de la cookie.
 */
export async function liveUrl(merchantId: string): Promise<string | null> {
  try {
    const { ticket } = await merchantCall((api) =>
      api.POST("/v1/merchants/{merchantId}/live/ticket", { params: { path: { merchantId } } }),
    );
    const base = process.env.API_PUBLIC_URL ?? API_URL;
    return `${base}/v1/merchants/${merchantId}/live?ticket=${encodeURIComponent(ticket)}`;
  } catch {
    return null;
  }
}
