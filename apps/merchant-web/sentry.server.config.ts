import * as Sentry from "@sentry/nextjs";

/** Sentry en el runtime server de Next.js (ADR 0061). Sin DSN no hace nada. */
const environment = process.env.SENTRY_ENVIRONMENT ?? process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV;

Sentry.init({
  dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment,
  tracesSampleRate: environment === "production" ? 0.1 : 1.0,
  // Los server actions mandan fotos y datos de clientes: sin cuerpos ni cookies.
  dataCollection: { userInfo: false, cookies: false, httpBodies: [] },
});
