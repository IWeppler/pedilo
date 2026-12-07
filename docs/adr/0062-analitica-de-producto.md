# 0062 — Analítica de producto con PostHog

- **Estado:** Aceptada
- **Fecha:** 2026-12-04

## Contexto
Sentry dice qué se rompe (ADR 0061), pero no qué hace la gente: cuántos abren la app, ven un comercio, arman el carrito y piden, y en qué paso se van. La hoja Decisiones eligió PostHog (backlog 19.1, 19.2, 19.3 y 19.7). Con el volumen del piloto entra en el plan gratis (1 millón de eventos por mes).

## Decisión
**Plan de eventos tipado** (`packages/domain/src/analytics.ts`):
- Una lista cerrada de eventos con sus propiedades. La app y la API mandan eventos solo con un `track` tipado con esa lista, así que un evento o una propiedad que no está en el plan no compila.
- Nombres en snake_case. Comercio y ciudad van por slug (`merchant_slug`, `city_slug`), que conocen la app y la API: el embudo se corta igual de los dos lados.

**Embudo del cliente** (19.3):
1. `Application Opened`: lo manda el SDK.
2. `merchant_viewed`.
3. `product_added`.
4. `checkout_submitted`. Si la API rechaza el pedido, `checkout_failed` lleva el motivo.
5. `order_placed`: el pedido llegó al comercio. Lo manda la API: al crearlo si se paga al recibir, al aprobarse el pago si es con tarjeta.
6. `order_delivered`, o `order_cancelled` con el estado y quién lo cortó. También los manda la API.

Los pasos 5 y 6 salen del servidor porque la app no puede asegurarlos: el cliente puede cerrarla antes. Van con el id del cliente, el mismo con el que la app se identifica, así PostHog une los dos lados.

**App del cliente** (`posthog-react-native`):
- Las pantallas se registran por ruta de expo-router (`merchant/[slug]`), no por URL.
- Sin captura de toques ni grabación de sesiones. La grabación es el 19.14, aparte.
- Sin `EXPO_PUBLIC_POSTHOG_KEY` no se manda nada.

**API** (`posthog-node`):
- Los eventos se mandan en lotes y en segundo plano: nunca frenan ni rompen un pedido. Al apagar el proceso se manda lo que quedó en la cola.
- Sin `POSTHOG_API_KEY` no se manda nada.

**Datos personales (Ley 25.326, 19.7):**
- Nunca se mandan nombre, teléfono, email, dirección ni texto libre. Solo ids, montos, enums y contadores.
- Las personas se identifican solo por el id de usuario.
- En «Cuenta» está el interruptor «Compartir datos de uso», prendido por defecto. Al apagarlo:
  - la app deja de mandar eventos;
  - se guarda en `customer_profiles.analytics_opt_out` (`PUT /v1/customer/me/analytics`);
  - la API deja de mandar los eventos de los pedidos de esa cuenta.
- La política de privacidad tiene que nombrar la analítica: queda en la revisión legal (SPEC, antes del piloto pago).

## Consecuencias
- Los eventos del servidor salen dentro de la transacción del cambio de estado. Si esa transacción se deshace, cosa rara, el evento ya salió. Es analítica, no contabilidad: los números de negocio (19.4) se sacan de la base.
- Faltan la app del repartidor y los paneles de comercio y admin (resto del 19.2), y los tableros en PostHog (embudo por ciudad y por semana).
