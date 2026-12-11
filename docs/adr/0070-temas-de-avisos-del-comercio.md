# 0070 — Qué avisos recibe cada dispositivo del comercio

- **Estado:** Aceptada
- **Fecha:** 2026-12-11

## Contexto
El menú de la campana del panel solo listaba los pedidos nuevos. Abajo decía «Activá el sonido y las notificaciones para no perder pedidos» y tenía un enlace «Configurar avisos» que llevaba a «Mi comercio». Ahí había tres controles separados: el sonido, las notificaciones del navegador con el panel abierto y las notificaciones con el panel cerrado (Web Push, ADR 0009). Cada dispositivo registrado recibía todos los avisos: pedidos, mensajes del chat (ADR 0058), problemas del reparto (ADR 0067), reclamos (ADR 0020) y la pausa por mora (ADR 0068). No se podía elegir.

## Decisión
- **Dos preguntas, en el mismo lugar:** la campana y «Mi comercio» muestran la misma configuración.
  - **Sonido** (sí o no): la alarma de la pestaña mientras haya pedidos nuevos sin ver.
  - **Notificaciones:** llegan a este dispositivo aunque el panel esté cerrado. Se activan ahí mismo y se elige qué temas recibir.
- **Temas** (`MerchantAlertTopic` en `@pedilo/domain`):
  - Pedidos nuevos (incluye el recordatorio de un pedido programado).
  - Mensajes.
  - Problemas con el reparto.
  - Reclamos.
  - Tu cuenta.
- **Se elige por dispositivo:** `push_subscriptions.muted_topics` guarda los temas apagados. Por defecto llegan todos.
  - El envío saltea los dispositivos que apagaron el tema del aviso.
  - El aviso de prueba llega siempre.
  - Rutas: `GET` y `PUT /v1/merchants/{id}/push-subscriptions/preferences`, por endpoint.
- **La notificación con la pestaña abierta** de un pedido nuevo también respeta «Pedidos nuevos» apagado (copia local de los temas).
- **El punto ámbar de la campana** marca solo el sonido apagado, que es lo que hace perder un pedido con el panel abierto.

## Consecuencias
- Migración `0062`: columna `muted_topics` con `'{}'` por defecto. Los dispositivos ya registrados siguen recibiendo todo.
- Un comercio puede apagar «Pedidos nuevos» en un dispositivo. Igual se entera por la alarma y el banner con el panel abierto, y por los otros dispositivos.
