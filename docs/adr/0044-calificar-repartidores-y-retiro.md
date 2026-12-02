# 0044 — Calificar repartidores y el retiro

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
ADR 0031 dejó pendiente la segunda parte de SPEC §11.3: el cliente y el comercio califican al repartidor, y el repartidor califica el retiro en el comercio. La SPEC también pide no culpar al repartidor por la demora de la cocina ni al comercio por la espera en la entrega.

## Decisión
- La tabla `delivery_ratings` (migración 0036) guarda una calificación por reparto y tipo: `COURIER_BY_CUSTOMER`, `COURIER_BY_MERCHANT` o `PICKUP_BY_COURIER`. Cada una tiene de 1 a 5 estrellas y un comentario opcional de hasta 500 caracteres. Se puede calificar una sola vez y hasta 14 días después.
- **Cuándo se puede calificar:** el cliente, cuando el pedido se entregó con un repartidor de Pedilo (si no hubo repartidor, responde `NO_COURIER`). El comercio, cuando el reparto se entregó o falló, porque el repartidor hizo el viaje igual. El repartidor, desde que retiró el pedido.
- **Rutas:**
  - `POST /customer/orders/{id}/courier-rating`
  - `POST /merchants/{id}/deliveries/{id}/courier-rating`
  - `POST /courier/deliveries/{id}/pickup-rating`
  - `GET /courier/ratings`
  - Las listas existentes traen en qué quedó cada calificación: `courierRating` y `courierRatableUntil` en los pedidos del cliente, `courierRating` en el tablero del comercio y `pickupRating` en los repartos del repartidor.
- **Quién ve qué:**
  - El repartidor ve su promedio y los comentarios recién desde 5 calificaciones, sin saber quién calificó.
  - El comercio ve el promedio del retiro y los comentarios desde 5, sin el pedido ni el repartidor.
  - El admin ve todo: el promedio de cada repartidor y sus últimos comentarios con la referencia del reparto.
- **No imputar demoras:** el cliente ve el aviso «la demora en la cocina no es del repartidor».

## Consecuencias
- Ninguna calificación es pública en la app y no hay sanciones automáticas (SPEC: restricciones solo después de revisión).
- Si el cliente elimina su cuenta, se borran sus comentarios y las estrellas siguen contando.
- Pendiente: motivos predefinidos (llegó tarde, no estaba listo…) para separar las demoras de forma objetiva, respuesta y moderación, y ver las calificaciones de los repartos pedidos sin pedido del marketplace.
