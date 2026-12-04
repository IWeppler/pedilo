import * as Sentry from "@sentry/nextjs";

/** Carga Sentry en el servidor (ADR 0061). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Errores de Server Components, del proxy y de los route handlers.
export const onRequestError = Sentry.captureRequestError;
