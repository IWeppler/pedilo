import { ApiError, unwrap } from "@pedilo/api-client";

import { apiClient } from "@/lib/api";
import { getToken } from "@/lib/session";

/**
 * Cuántos pedidos llevan 3 minutos sin que el comercio los vea (ADR 0060). Lo consulta el aviso
 * del navbar desde cualquier página del panel; el token queda del lado del servidor.
 */
export async function GET() {
  const token = await getToken();
  if (!token) return Response.json({ alertCount: 0 }, { status: 401 });
  try {
    const board = await unwrap(apiClient(token).GET("/v1/admin/live"));
    return Response.json({ alertCount: board.alertCount }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    const status = err instanceof ApiError && (err.isUnauthorized || err.isForbidden) ? 401 : 502;
    return Response.json({ alertCount: 0 }, { status });
  }
}
