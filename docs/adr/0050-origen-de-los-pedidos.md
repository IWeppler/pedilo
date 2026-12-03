# 0050 — Origen de los pedidos: banners y ofertas de la home

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
Los banners publicitarios (ADR 0048) cuentan impresiones y clics, pero no cuántos pedidos traen. Ese es el dato que justifica venderle un banner a un comercio. Las ofertas de la home (ADR 0030) no cuentan nada.

## Opciones consideradas
- **Atribución en el servidor** (cruzar clics y pedidos por usuario) vs **la app manda el origen al pedir**. La app: los clics no guardan quién tocó, y la app es la que sabe qué tocó el cliente antes de pedir.
- **Primer toque** vs **último toque**. Último: es el que llevó al cliente a ese comercio.
- **Ventana de la sesión** vs **24 horas**. 24 horas: muchos miran el banner a la tarde y piden a la noche.

## Decisión
- **App:** al tocar un banner o una oferta guarda en el teléfono el origen (tipo, id, comercio y hora). Un toque nuevo reemplaza al anterior.
  - Si el cliente pide en ese mismo comercio dentro de las 24 horas, el pedido sale con `source: { kind, id }`.
  - Con el pedido creado, el origen se borra: cuenta para un solo pedido.
- **API:** `orders.source_kind` (`BANNER` | `OFFER`) y `orders.source_id` (migración 0043).
  - Se guarda solo si el banner, o la oferta (no un cupón), es de ese comercio.
  - Un origen que no corresponde se descarta en silencio: es una métrica y nunca hace fallar un pedido.
  - Sin FK: el banner o la promo son de otros módulos y pueden borrarse.
- **Ofertas de la home:** `promotion_offer_stats`, impresiones y clics por día como `ad_banner_stats`. `POST /v1/public/offers/:promotionId/events`.
- **Métricas del admin:** para cada banner y oferta, impresiones, clics, CTR, pedidos completados, ventas (subtotal) y conversión (pedidos / clics).

## Consecuencias
- Un cliente que vio el banner pero entró al comercio por otro lado no se atribuye: el número es un piso.
- Los pedidos anteriores a esta migración no tienen origen.
