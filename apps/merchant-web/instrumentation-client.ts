import * as Sentry from "@sentry/nextjs";

/**
 * Sentry en el navegador (ADR 0061). Sin `NEXT_PUBLIC_SENTRY_DSN` no hace nada.
 * Session Replay tapa todo el texto y las imágenes: el panel muestra nombre, teléfono y dirección
 * de los clientes (Ley 25.326).
 */
const environment = process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV;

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

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
