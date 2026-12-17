import { ApiError, createApiClient, fetchWithTimeout, type paths, unwrap } from "@pedilo/api-client";
import { useQuery } from "@tanstack/react-query";

import { API_URL } from "./config";

/** De dónde sale el token en cada request (lo fija `AuthProvider`). */
let tokenSource: () => Promise<string | null> = async () => null;
export function setTokenSource(source: () => Promise<string | null>) {
  tokenSource = source;
}

/** Con mala señal es mejor cortar y reintentar que esperar sin fin (ADR 0082). */
export const REQUEST_TIMEOUT_MS = 20_000;
export const api = createApiClient({ baseUrl: API_URL, getToken: () => tokenSource(), fetch: fetchWithTimeout(REQUEST_TIMEOUT_MS) });
/** El token de ahora, para lo que no pasa por el cliente de la API (el canal en vivo). */
export const currentToken = () => tokenSource();

type JsonOf<T> = T extends { content: { "application/json": infer B } } ? B : never;
export type Courier = JsonOf<paths["/v1/courier/me"]["get"]["responses"][200]>;
export type Offer = JsonOf<paths["/v1/courier/offers"]["get"]["responses"][200]>[number];
export type Delivery = JsonOf<paths["/v1/courier/deliveries"]["get"]["responses"][200]>[number];

/** `null` = todavía no se registró como repartidor. */
export function useMe(enabled = true) {
  return useQuery({
    queryKey: ["courier", "me"],
    enabled,
    queryFn: async (): Promise<Courier | null> => {
      try {
        return await unwrap(api.GET("/v1/courier/me"));
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    // El admin puede aprobarlo (o levantarle la suspensión) mientras mira la pantalla.
    refetchInterval: (q) => (q.state.data && q.state.data.status !== "APPROVED" ? 30_000 : false),
  });
}

/** Con el canal en vivo abierto los cambios llegan solos: la consulta periódica queda de respaldo (ADR 0095). */
let liveConnected = false;
export function setLiveConnected(connected: boolean) {
  liveConnected = connected;
}

/**
 * Ofertas abiertas. Sin canal en vivo se consultan cada 8 s con la app en primer plano: el push no
 * garantiza entrega inmediata (SPEC §9.3), así que la consulta periódica es la red de seguridad.
 */
export function useOffers(enabled: boolean) {
  return useQuery({
    queryKey: ["courier", "offers"],
    enabled,
    queryFn: () => unwrap(api.GET("/v1/courier/offers")),
    refetchInterval: () => (liveConnected ? 30_000 : 8_000),
  });
}

export function useMyDeliveries(scope: "active" | "done", enabled = true) {
  return useQuery({
    queryKey: ["courier", "deliveries", scope],
    enabled,
    queryFn: () => unwrap(api.GET("/v1/courier/deliveries", { params: { query: { scope } } })),
    refetchInterval: () => (scope !== "active" ? false : liveConnected ? 60_000 : 15_000),
  });
}

export type Earnings = JsonOf<paths["/v1/courier/earnings"]["get"]["responses"][200]>;

/** Lo que generó hoy, esta semana, la pasada y este mes (ADR 0084). */
export function useEarnings() {
  return useQuery({ queryKey: ["courier", "earnings"], queryFn: () => unwrap(api.GET("/v1/courier/earnings")) });
}

export type Balance = JsonOf<paths["/v1/courier/balances"]["get"]["responses"][200]>[number];

/** Saldos con cada comercio (pagos que te deben y efectivo que debés rendir). */
export function useBalances() {
  return useQuery({ queryKey: ["courier", "balances"], queryFn: () => unwrap(api.GET("/v1/courier/balances")) });
}

export function useCities() {
  return useQuery({ queryKey: ["cities"], queryFn: () => unwrap(api.GET("/v1/cities")), staleTime: 60 * 60 * 1000 });
}
