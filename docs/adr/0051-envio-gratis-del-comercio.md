# 0051 — Envío gratis del comercio

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
Pedilo ya puede regalar el envío con sus promos (ADR 0047), pero el comercio no: la única forma era poner el envío de la zona en $0.

Ese costo es también lo que la app le sugiere pagar al repartidor (ADR 0014). Con $0, el comercio pedía repartidor por $0 y nadie aceptaba. En ciudades chicas como Tostado no hay envío por zona: hay un costo único.

## Opciones consideradas
- **Dos precios en cada zona** (lo que paga el cliente y lo que se le paga al repartidor). Descartada: suma un campo que en una ciudad con un solo envío no aporta, y no sirve para regalar el envío solo un rato o desde un mínimo.
- **Envío gratis como otro tipo de promo del comercio.** Elegida: usa lo que ya tienen las promos (oferta o cupón, mínimo, fechas, cupo, usos por cliente) y el costo del envío queda intacto.
- **Que se sume a las otras promos del comercio** vs **que compita con ellas**. Compite: las promos del comercio no se acumulan (ADR 0030) y el pedido lleva la que más le ahorra al cliente.

## Decisión
- **Dominio:** `DiscountType.FREE_DELIVERY`, con `value` 0 y siempre para todo el menú.
  - Descuenta el envío del pedido si hay envío y se llega al mínimo. Si no, no aplica (`NO_DELIVERY_FEE` o `MIN_NOT_MET`).
  - `splitMerchantDiscount` separa el descuento del comercio en la parte de los productos y la del envío.
- **Pedido:**
  - El envío conserva su costo (`deliveryFeeMinor`), que es lo que se le sugiere al repartidor.
  - El descuento va en `discountMinor`, como cualquier promo del comercio.
  - La comisión es sobre `subtotal − descuento de productos`: regalar el envío no la baja.
  - La promo de Pedilo recibe el envío ya descontado, así que Pedilo no regala un envío que ya regaló el comercio.
  - `promotion.freeDelivery` en la cotización y en el pedido, para mostrar el envío como «Gratis».
- **Base:** se amplían los checks `promotions_discount_type_check` y `promotions_value_check` (migración 0044).
- **Panel:** la opción «Envío gratis» en el formulario de promos, sin monto ni productos; el pedido mínimo es opcional.
- **App:** el resumen muestra «Envío (título de la promo): Gratis» en lugar de una línea de descuento aparte.

## Consecuencias
- El comercio le paga al repartidor su tarifa igual. La cuenta entre comercio y repartidor (`courier_merchant_entries`) ya separa la tarifa del efectivo cobrado: con pago en efectivo, el repartidor cobra el pedido sin envío.
- Los reportes cuentan el envío regalado como descuento del comercio («Descuentos que pusiste vos»).
- Un pedido cuya zona cobra $0 sigue sin tarifa sugerida: el panel pide escribir cuánto se le paga al repartidor.
