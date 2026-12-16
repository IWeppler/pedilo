type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * `fetch` que corta a los `ms`. En Android, React Native espera sin límite: con una conexión que se
 * cayó a mitad de camino, el pedido no termina nunca (ADR 0082).
 */
export function fetchWithTimeout(ms: number, base: Fetch = (input, init) => fetch(input, init)): Fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const caller = init?.signal ?? (input instanceof Request ? input.signal : null);
    if (caller?.aborted) abort();
    caller?.addEventListener("abort", abort);
    const timer = setTimeout(abort, ms);
    try {
      return await base(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
      caller?.removeEventListener("abort", abort);
    }
  };
}
