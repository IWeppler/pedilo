# 0066 — Tarifa de servicio al cliente y cuota mensual del comercio

- **Estado:** Aceptada (reemplaza al ADR 0033; extiende el ADR 0049)
- **Fecha:** 2026-12-10

## Contexto

El ADR 0033 cobraba al comercio un 3% del subtotal de cada pedido completado. La decisión de producto del 2026-12-10 cambia de quién sale la plata: Pedilo deja de cobrar una comisión por pedido al comercio. En su lugar cobra **$300 por pedido al cliente**, como tarifa de servicio visible en el checkout (ADR 0049), y una **cuota fija de $25.000 por mes** a cada comercio.

Así el comercio paga un monto fijo y predecible, y no tiene incentivo para cobrar por fuera de la app para ahorrarse un porcentaje.

## Opciones consideradas

- **Mantener el 3% y sumar la cuota** — dos cobros al comercio, más difícil de explicar.
- **Solo cuota** — no escala con el uso y deja a Pedilo sin ingreso por pedido.
- **Tarifa al cliente y cuota al comercio** (elegida) — un ingreso por pedido que paga quien compra y un ingreso fijo por comercio.

## Decisión

### Sin comisión por pedido

- Los pedidos nuevos ya no calculan comisión: `pricing_version_id`, `commission_*` quedan en `null` y no se devenga `ACCRUED` al completarlos.
- Los pedidos viejos conservan la comisión congelada (ADR 0012): se siguen viendo y liquidando igual, y los reclamos la ajustan como antes.
- El mecanismo de versiones de precios del ADR 0012 queda en la base, sin uso para pedidos nuevos.

### Tarifa de servicio: $300 por pedido, la paga el cliente

- Valor inicial de $300, editable desde Admin → Tarifas. El admin la deja **apagada**, la **activa ahora** o **programa** el día de inicio.
- **Con Mercado Pago** se retiene en el momento como `application_fee` / `marketplace_fee`. Es lo único que retiene Pedilo en un pago con tarjeta o con saldo.
- **En efectivo o por transferencia** la cobra el comercio por cuenta de Pedilo. Se devenga como asiento `SERVICE_FEE` cuando el pedido se completa **y** el cobro está confirmado. Entra en la liquidación semanal cuando lo acumulado llega a $10.000; si no, espera al corte siguiente.
- **Límite de deuda por cobros manuales:** el saldo pendiente con Pedilo, más las tarifas de pedidos manuales en curso, más la del pedido nuevo no puede superar $20.000. Si lo supera, el pedido en efectivo o por transferencia se rechaza con `409 OFFLINE_PAYMENT_UNAVAILABLE` y el cliente puede pagar con Mercado Pago.
- **Diferencias de cobro:** si el comercio recibió menos que el total, lo reporta desde el pedido con el monto y el motivo. El admin las ve en Admin → Tarifas.
- Los reportes del comercio cuentan sus ventas **sin** la tarifa de servicio, porque esa plata no es suya.

### Cuota mensual: $25.000 por comercio

- Cada comercio aprobado o suspendido puede tener una cuota mensual. El valor inicial es $25.000 y el admin lo cambia por comercio desde Admin → Suscripciones; el cambio rige desde el mes siguiente (`subscription_terms.from_month`) y los meses anteriores no cambian.
- Un comercio sin cuota queda **no adherido** (para emprendedores o eventos benéficos que no pagan).
- El admin registra los pagos de cada mes, con monto y referencia. Estado del mes: pendiente, pago parcial, pagado o vencido (mes anterior sin saldar).
- El comercio ve su cuota y lo pendiente del mes en «Suscripción y liquidaciones».

## Consecuencias

- El cliente paga $300 más por pedido y lo ve como «Tarifa de servicio». El comercio paga un monto fijo y no ve más comisiones en sus pedidos nuevos.
- Migración `0059_suscripciones_comercios.sql`: tablas `subscription_terms` y `subscription_payments`.
- Pendiente: que el comercio pague la cuota y la tarifa con un link de Mercado Pago desde su panel, y la mora escalonada (`MODELO-DE-NEGOCIO.md`, requiere validación legal). Hoy el admin registra los pagos a mano.
- Pendiente: el mínimo de $10.000 para liquidar tarifas y el límite de $20.000 son constantes en el código. Según la regla de configuración de negocio, tienen que pasar a la base y editarse desde el admin.
