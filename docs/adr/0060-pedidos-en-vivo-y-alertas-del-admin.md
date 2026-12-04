# 0060 — Pedidos en vivo y alertas del admin

- **Estado:** Aceptada
- **Fecha:** 2026-12-04

## Contexto
El comercio acepta cada pedido a mano (ADR 0008) y el panel suena hasta que alguien toca «Visto». Si nadie lo ve, el pedido vence a los 10 minutos y el cliente se queda sin comida. La SPEC pide que Pedilo se entere antes, a los 3 minutos, para llamar al comercio (backlog 12.2). El admin tampoco tenía un lugar donde ver lo que hay que atender ya: reembolsos que Mercado Pago no pudo hacer y webhooks con error (backlog 13.2).

## Decisión
**Endpoint:** `GET /v1/admin/live`, solo para el admin. No crea tablas: lee lo que ya existe. Devuelve:
- **Pedidos en curso por estado.**
- **Pedidos sin aceptar** (`PLACED`), con el comercio y su teléfono de contacto. La espera se cuenta desde que el pedido llegó al comercio: el evento a `PLACED`, que con tarjeta es al aprobarse el pago. Si nadie del comercio lo vio (`acknowledged_at` vacío) en **3 minutos**, el pedido es **alerta**. Las alertas van primero.
- **Reembolsos bloqueados:** pagos en `REFUND_BLOCKED` o `MANUAL_REVIEW`, con el último error del reembolso.
- **Webhooks de Mercado Pago** de los últimos 7 días que fallaron, o que llevan más de 5 minutos sin procesarse.

**Panel del admin:**
- Página **«En vivo»**, primera del menú y donde abre el panel. Se recarga sola cada 15 segundos, así que una alerta aparece a más tardar a los 3:15.
- **Aviso en el navbar de todas las páginas:** «N pedidos sin ver» en rojo, con link a «En vivo». El número también va en el título de la pestaña.
- **Sonido:** suena cuando aparece una alerta nueva. Se activa a mano con el botón del parlante, porque el navegador no deja sonar sin un toque previo, y queda recordado en ese navegador.

**Push al admin con la pestaña cerrada (Web Push):**
- Cada admin lo activa por navegador desde «En vivo». Las suscripciones van en `admin_push_subscriptions` (migración 0050), aparte de las de los comercios.
- Al llegar un pedido al comercio se encola, en la misma transacción, un aviso `ORDER_UNSEEN` para el admin que sale a los 3 minutos.
- Al momento de mandarlo se revisa el pedido: si ya no espera al comercio o alguien lo vio, se descarta (`SKIPPED`). Así no hace falta tocar cada lugar donde el pedido avanza.
- Va a todos los navegadores de admin registrados. `notification_outbox.merchant_id` pasa a aceptar null solo para avisos al admin, como la prueba.
- En iPhone solo llega si el panel se agrega a la pantalla de inicio; en Android y en la computadora alcanza con el navegador.

**Consulta y no SSE:** el umbral se cumple por el paso del tiempo, no por un cambio en la base, así que no hay ningún `pg_notify` que mandar. Una consulta cada 15 segundos de un solo admin es barata.

## Consecuencias
- Sin ningún navegador de admin con las alertas activadas y sin el panel abierto, nadie se entera. Por email queda para cuando haya dominio (ADR 0032).
- Si un comercio no recibe la alarma porque tiene el panel cerrado y sin Web Push, el admin lo ve igual y lo llama.
- Las listas muestran hasta 50 filas cada una.
