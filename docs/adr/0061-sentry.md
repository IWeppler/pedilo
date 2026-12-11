# 0061 — Errores y trazas con Sentry

- **Estado:** Aceptada
- **Fecha:** 2026-12-04

## Contexto
Los errores de la API y de los paneles solo quedaban en los logs de Fly, y nadie los miraba hasta que un comercio se quejaba. La hoja Decisiones ya eligió Sentry para los errores (backlog 17.5).

## Decisión
**Proyectos** en la organización `voyya` de Sentry, uno por app:
- `pedilo-api`: la API de Fastify.
- `pedilo-merchant-web`: el panel de comercios.
- `pedilo-admin-web`: el panel del admin (sumado el 2026-12-10).
- `pedilo-customer-mobile` y `pedilo-courier-mobile`: las apps de Expo.

**API** (`@sentry/node`):
- `src/instrument.ts` se carga con `--import` antes que la API, en `dev`, en `start` y en el Dockerfile.
- Manda los errores 5xx de las rutas (`setupFastifyErrorHandler`) y los de los workers, con el nombre del worker.
- Manda los logs de pino desde «info» y trazas: todas en desarrollo, una de cada diez en producción.
- La API corre el TypeScript directo con tsx, así que los stack traces ya muestran el código original sin subir source maps.

**Panel de comercios** (`@sentry/nextjs`):
- Errores del navegador, de Server Components y de los route handlers, más trazas con las mismas tasas que la API.
- Session Replay del 10% de las sesiones y de todas las que tienen un error.
- Con `SENTRY_AUTH_TOKEN` en el build se suben los source maps.

**Panel del admin** (`@sentry/nextjs`): igual que el de comercios, pero el replay se graba solo en las sesiones con un error. Lo usan pocas personas y así no gasta el cupo de replays.

**Datos personales (Ley 25.326):**
- Los pedidos traen nombre, teléfono y dirección del cliente.
- No se mandan cuerpos de requests ni cookies, y no se arma el usuario automáticamente.
- La API tampoco manda los encabezados `authorization`, `x-order-token` ni `idempotency-key`.
- El replay tapa todo el texto, los campos y las imágenes.

**Configuración:**
- Sin DSN no se manda nada, así que los tests y el desarrollo sin cuenta siguen igual.
- API: `SENTRY_DSN` y `SENTRY_ENVIRONMENT`. El release sale de `FLY_IMAGE_REF`.
- Panel: `NEXT_PUBLIC_SENTRY_DSN` y `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, y `SENTRY_AUTH_TOKEN` solo en el build.

## Consecuencias
- El plan gratis de Sentry tiene cupos de eventos, trazas y replays. Si se pasan, hay que bajar las tasas.
- Cada app nueva repite esto con su propio proyecto de Sentry.
