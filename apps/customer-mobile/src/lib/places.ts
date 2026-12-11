import { ApiError, unwrap } from "@pedilo/api-client";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "./api";

export interface PlaceSuggestion {
  placeId: string;
  main: string;
  secondary: string | null;
}

const DEBOUNCE_MS = 300;
const MIN_CHARS = 3;
/** Token de sesión de Google: agrupa una búsqueda y su detalle en un solo cobro (ADR 0069). */
const newSession = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/**
 * Sugerencias de direcciones mientras se escribe (ADR 0069). Si la API no tiene el servicio
 * configurado, deja de consultar y el campo queda libre, como antes.
 */
export function useAddressSuggestions(query: string, opts: { enabled: boolean; citySlug: string | undefined }) {
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const session = useRef(newSession());
  const seq = useRef(0);
  const q = query.trim();
  const active = opts.enabled && !unavailable && q.length >= MIN_CHARS;

  useEffect(() => {
    const id = ++seq.current;
    if (!active) return;
    const timer = setTimeout(() => {
      unwrap(
        api.GET("/v1/places/autocomplete", {
          params: { query: { q, session: session.current, ...(opts.citySlug && { citySlug: opts.citySlug }) } },
        }),
      )
        .then((res) => {
          if (id === seq.current) setSuggestions(res.suggestions);
        })
        .catch((err: unknown) => {
          if (id !== seq.current) return;
          setSuggestions([]);
          if (err instanceof ApiError && err.status === 503 && (err.details as { reason?: string } | undefined)?.reason === "NOT_CONFIGURED") {
            setUnavailable(true);
          }
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [active, q, opts.citySlug]);

  /** Calle, número y ubicación de la sugerencia elegida; null si no se pudo. Cierra la sesión. */
  const resolve = useCallback(async (s: PlaceSuggestion) => {
    seq.current++;
    setSuggestions([]);
    const current = session.current;
    session.current = newSession();
    try {
      return await unwrap(api.GET("/v1/places/details", { params: { query: { placeId: s.placeId, session: current } } }));
    } catch {
      return null;
    }
  }, []);

  // Sin búsqueda activa (texto corto, sugerencia ya elegida) no se muestra lo de antes.
  return { suggestions: active ? suggestions : [], resolve };
}
