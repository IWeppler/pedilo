/**
 * Piezas sin pantalla del tablero de pedidos del comercio (ADR 0079): cuándo recargar y qué hacer
 * cuando se corta internet.
 */

export interface RefreshGate {
  /** Versión que trajo el pulso. Devuelve si hay que recargar el tablero ahora. */
  seen(version: string): boolean;
  /** Empieza una acción de este panel: mientras dure, no se recarga. */
  begin(): void;
  /** Termina la acción, con la versión que ya dejó dibujada (si la sabe). Devuelve si hay que recargar. */
  end(version: string | undefined): boolean;
}

/**
 * Decide cuándo recargar el tablero. Una acción del propio panel ya vuelve con los datos nuevos:
 * el aviso en vivo de ese mismo cambio no tiene que pedir todo otra vez. Si mientras tanto cambió
 * otra cosa, se recarga al terminar.
 */
export function createRefreshGate(): RefreshGate {
  let shown: string | null = null;
  let latest: string | null = null;
  let running = 0;
  return {
    seen(version) {
      if (shown === null) shown = version;
      if (running > 0) {
        latest = version;
        return false;
      }
      const changed = shown !== version;
      shown = version;
      return changed;
    },
    begin() {
      running++;
    },
    end(version) {
      running = Math.max(0, running - 1);
      if (version !== undefined) shown = version;
      if (running > 0 || latest === null) return false;
      const changed = latest !== shown;
      shown = latest;
      latest = null;
      return changed;
    },
  };
}

/**
 * No se sabe si el servidor llegó a guardar (pudo perderse solo la respuesta), y por eso tampoco
 * se reintenta solo: repetir una acción podría duplicarla.
 */
export const CONNECTION_LOST_MESSAGE = "Se cortó la conexión. Cuando vuelva, fijate si el cambio quedó; si no, probá de nuevo.";

/** El navegador no pudo hablar con el servidor. Los errores que manda Next traen `digest`. */
export function isConnectionError(err: unknown): boolean {
  return err instanceof TypeError && !("digest" in err);
}

/** Corre una Server Action: un corte de red vuelve como mensaje y no como una pantalla de error. */
export async function withConnection<T>(action: () => Promise<T>): Promise<T | { message: string }> {
  try {
    return await action();
  } catch (err) {
    if (isConnectionError(err)) return { message: CONNECTION_LOST_MESSAGE };
    throw err;
  }
}

/**
 * `fetch` que repite una vez las lecturas que se cortan (p. ej. una conexión reusada que el otro
 * lado acaba de cerrar). Los cambios no se repiten: podrían quedar hechos dos veces.
 */
export function fetchRetryingReads(base: typeof fetch = fetch): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await base(request);
    } catch (err) {
      if (request.method !== "GET" || !isConnectionError(err)) throw err;
      return base(request);
    }
  };
}
