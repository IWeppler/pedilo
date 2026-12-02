# 0047 — Promos pagadas por Pedilo

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
ADR 0030 cubre las promos que paga el comercio. Para crecer en las ciudades del piloto, Pedilo necesita sus propias promos. El usuario definió:

- **Cuáles:** bienvenida, envío gratis, cupón de campaña y descuento automático por ciudad y fechas.
- **Cómo se compensan:** con un crédito al comercio en la liquidación.
- **Cómo se combinan:** se suman a la del comercio.

## Decisión
- **Tablas** (migración 0039):
  - `platform_promotions`, con `kind` AUTO, COUPON o WELCOME y `benefit` PERCENT, FIXED o FREE_DELIVERY. Las cuatro promos pedidas salen de combinar las dos columnas.
  - El alcance va en `platform_promotion_cities` y `platform_promotion_merchants`; sin filas, vale para todas las ciudades o todos los comercios.
  - Fechas, mínimo, tope, cupo y límite por cliente funcionan como en ADR 0030. La bienvenida y los cupones vienen con un uso por cliente.
  - Los usos se registran en `platform_promotion_redemptions`, con cupo atómico, y vuelven al cupo si el pedido se cancela, se rechaza o vence.
- **Cálculo** (`evaluatePlatformPromotion`):
  1. Primero se aplica la promo del comercio y después la de Pedilo, sobre lo que quedó de los productos.
  2. El envío gratis descuenta el envío, así que en un retiro no aplica.
  3. El total nunca baja de 0, y el check `orders_amounts_check` ahora incluye `platform_discount_minor`.
- **Una promo de Pedilo por pedido:**
  - Con un cupón de Pedilo, va ese. Los códigos de Pedilo son únicos y le ganan a un cupón del comercio con el mismo texto; en ese caso, el comercio aplica solo su oferta automática.
  - Sin cupón, va la automática o la de bienvenida que más descuente.
  - La bienvenida aplica si el cliente no tiene pedidos que hayan seguido (los rechazados, cancelados o vencidos no cuentan).
- **Compensación:** cuando el pedido se completa, se crea en `commission_entries` un asiento `PROMO_CREDIT` negativo por el descuento de Pedilo. Hay uno por pedido, y se crea también si el cliente pagó con tarjeta.
  - Es un crédito contra la comisión de la liquidación semanal. Si supera lo que debe el comercio, la liquidación no se emite (total ≤ 0) y el saldo a favor se arrastra.
  - La comisión se sigue calculando sobre el subtotal menos la promo del comercio, porque el comercio cobra la parte de Pedilo vía el crédito.
- **Admin:** `GET/POST/PUT /v1/admin/platform-promotions`. `fundedMinor` muestra lo que lleva pagado Pedilo.
- **Pedido y cotización:** suman `platformDiscountMinor` y `platformPromotion`.

## Consecuencias
- Si el crédito queda a favor del comercio, el pago de ese saldo es manual (un ajuste del admin) mientras no haya pagos salientes.
- Una devolución por reclamo no toca el crédito de Pedilo.

## Pantallas
- **Admin:** en «Promos de Pedilo» se ven los usos y lo que lleva pagado Pedilo, y se cargan las promos: tipo, beneficio, ciudades, comercios, fechas y cupo.
- **App:** el checkout y el detalle del pedido muestran la promo de Pedilo como una línea propia, aparte de la del comercio.
- **Panel del comercio:** el pedido muestra el descuento de Pedilo y avisa que se le acredita en la liquidación. El estado de cuenta lo lista como «Promo de Pedilo (crédito)».
