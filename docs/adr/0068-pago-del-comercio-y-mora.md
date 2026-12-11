# 0068 — Pago del comercio con link de Mercado Pago y mora escalonada

- **Estado:** Aceptada
- **Fecha:** 2026-12-10

## Contexto
Con el ADR 0066 el comercio le debe a Pedilo dos cosas: la cuota mensual y las liquidaciones semanales (tarifas de servicio de pedidos en efectivo o transferencia, banners y ajustes). Hasta ahora el admin registraba cada pago a mano y nada pasaba si el comercio no pagaba.

`MODELO-DE-NEGOCIO.md` pide un solo pago por mes desde el panel, con link de Mercado Pago, y una mora escalonada: día 1 aviso, día 5 advertencia, día 10 el comercio deja de aparecer en la app hasta que pague.

## Decisión
**Lo que se debe** (`billing/merchant-debt.ts`):
- Cuotas impagas desde el primer mes adherido hasta el actual, y liquidaciones con saldo, vencidas o no.
- Cada cosa tiene una fecha desde la que cuenta la mora: el día 1 del mes para la cuota (o el día que el comercio se adhirió, si fue después), y el vencimiento para la liquidación.

**Un solo pago por todo lo pendiente:**
- En «Suscripción y liquidaciones», el botón «Pagar $X con Mercado Pago» crea una preferencia de Checkout Pro con la cuenta de Pedilo (`MP_PLATFORM_ACCESS_TOKEN`), no con la del comercio.
- La referencia externa es `billing:<cobro>`. El link vence en 24 h. Si en la última hora ya se pidió uno por el mismo monto, se reutiliza.
- Al aprobarse, el pago se reparte de lo más viejo a lo más nuevo: pagos de cuota (`subscription_payments`) y pagos de liquidación con medio `MERCADO_PAGO`. Si sobra algo (el admin registró otro pago mientras tanto), queda en `unallocated_minor` para devolverlo.
- Se confirma por el webhook, que ya existía. Un pago que no es de ningún comercio conectado se consulta con la cuenta de Pedilo. También se confirma al volver al panel, consultando a Mercado Pago: en pruebas no llegan webhooks.
- Es idempotente: un cobro aprobado no se imputa dos veces. Solo imputa un pago aprobado con la referencia y el monto del cobro.

**Mora** (`billingLateness` en `@pedilo/domain`), según lo más viejo sin pagar:
- Día 1: aviso en todas las páginas del panel, «Tenés un pago pendiente».
- Día 5: advertencia, con la fecha en que deja de aparecer en la app.
- Día 10: un worker (cada 15 min) pausa el comercio (`merchants.billing_paused_at`) y le manda un Web Push.
- La pausa por mora no es la suspensión del admin:
  - El comercio no aparece en la app, en la página pública ni en favoritos, y no recibe pedidos nuevos.
  - El panel sigue andando entero, para que pueda pagar.
  - Al pagar se levanta sola.
- El admin puede eximir a un comercio de la pausa (`billing_pause_exempt`), por ejemplo mientras arregla un pago a mano. Sigue viendo los avisos.

## Consecuencias
- Migración `0060_mora_y_pago_del_comercio.sql`:
  - Tabla `merchant_billing_checkouts`.
  - Columnas `merchants.billing_paused_at`, `merchants.billing_pause_exempt` y `subscription_terms.created_at`.
  - Medio `MERCADO_PAGO` en `settlement_payments`.
- **Fecha de alta de la cuota:** las cuotas ya cargadas toman como fecha de alta la de la migración, así que la mora de esos comercios empieza a contar el día que se aplica, no antes.
- **Webhook:** el token de la cuenta de Pedilo tiene que ser de la misma app de Mercado Pago, para que su webhook llegue firmado con el mismo secreto.
- **Sin `MP_PLATFORM_ACCESS_TOKEN`:** no hay botón de pago. El panel dice que el pago se coordina con el equipo y el admin sigue registrando los pagos a mano. La mora y la pausa funcionan igual.
- **Pendiente:**
  - Anular un pago (devolución o contracargo de Mercado Pago).
  - Devolver lo que quedó sin imputar.
  - Revisión legal de la pausa automática.
