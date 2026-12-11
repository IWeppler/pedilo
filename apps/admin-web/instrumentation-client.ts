import * as Sentry from "@sentry/nextjs";

/**
 * Sentry en el navegador (ADR 0061). Sin `NEXT_PUBLIC_SENTRY_DSN` no hace nada.
 * Session Replay tapa todo el texto y las imágenes: el admin muestra datos de clientes, comercios
 * y repartidores (Ley 25.326).
 */
const environment = process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV;

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment,
  // Local, todas las trazas; en producción, una de cada diez.
  tracesSampleRate: environment === "production" ? 0.1 : 1.0,
  integrations: [Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true })],
  // El admin lo usan pocas personas: replay solo de las sesiones con un error.
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1.0,
  dataCollection: { userInfo: false },
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
