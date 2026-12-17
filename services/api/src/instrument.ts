import * as Sentry from "@sentry/node";

/**
 * Sentry (backlog 17.5, ADR 0061). Se carga con `--import` antes que la API, para que instrumente
 * Fastify, pino y Postgres desde el arranque. Sin `SENTRY_DSN` no hace nada (tests y desarrollo
 * sin cuenta).
 *
 * Datos personales (Ley 25.326): los cuerpos de los pedidos traen nombre, teléfono y dirección del
 * cliente, así que no se mandan cuerpos ni cookies, ni se arma el usuario automáticamente.
 */
const dsn = process.env.SENTRY_DSN;
const environment = process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? "development";
const isProduction = environment === "production";

if (dsn) {
  Sentry.init({
    dsn,
    environment,
    // Fly pone la imagen del deploy; si no, la que se pase a mano.
    release: process.env.SENTRY_RELEASE ?? process.env.FLY_IMAGE_REF,
    // Local, todas las trazas; en producción, una de cada diez.
    tracesSampleRate: isProduction ? 0.1 : 1.0,
    integrations: [
      // Los logs de Fastify (pino) van a Sentry desde «info», sin «debug». Los errores abren un
      // issue por su lado: las rutas con `setupFastifyErrorHandler` y los workers en el suyo.
      Sentry.pinoIntegration({ log: { levels: ["info", "warn", "error", "fatal"] } }),
    ],
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      // Traen tokens de pedidos y direcciones buscadas (ver `loggedRequest`).
      urlQueryParams: false,
      httpHeaders: { request: { deny: ["authorization", "cookie", "x-order-token", "idempotency-key"] }, response: false },
    },
  });
}
