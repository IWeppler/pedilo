import * as Sentry from "@sentry/nextjs";
import posthog from "posthog-js";

/**
 * Sentry en el navegador (ADR 0061). Sin `NEXT_PUBLIC_SENTRY_DSN` no hace nada.
 * Session Replay tapa todo el texto y las imágenes: el panel muestra nombre, teléfono y dirección
 * de los clientes (Ley 25.326).
 */
const environment = process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV;
const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim();
let posthogInitialized = false;

if (token && host) {
  posthog.init(token, {
    api_host: host,
    defaults: "2026-08-30",
    capture_exceptions: true,
    debug: process.env.NODE_ENV === "development",
  });
  posthogInitialized = true;
} else if (process.env.NODE_ENV === "development") {
  const missingVariable = token
    ? "NEXT_PUBLIC_POSTHOG_HOST"
    : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN";
  console.error(
    `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`,
  );
}

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment,
  // Local, todas las trazas; en producción, una de cada diez.
  tracesSampleRate: environment === "production" ? 0.1 : 1.0,
  integrations: [Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true })],
  // Replay del 10% de las sesiones y de todas las que tienen un error.
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
  dataCollection: { userInfo: false },
});

export function onRouterTransitionStart(
  ...args: Parameters<typeof Sentry.captureRouterTransitionStart>
) {
  Sentry.captureRouterTransitionStart(...args);

  if (posthogInitialized) {
    posthog.capture("$pageview");
  }
}
