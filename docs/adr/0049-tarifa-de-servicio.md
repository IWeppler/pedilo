# 0049 — Tarifa de servicio al cliente

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
El modelo de negocio (`docs/MODELO-DE-NEGOCIO.md`) suma un ingreso que no depende del comercio: el cliente paga una tarifa fija por pedido, de unos $300. Es el primer cobro del piloto, en el mes 3. Los planes de los comercios llegan en el mes 4.

## Opciones consideradas
- **Monto fijo** vs **porcentaje del pedido**. Fijo: es fácil de explicar y el cliente lo ve igual en todos los pedidos.
- **Configuración por variables de entorno** vs **desde el admin**. Desde el admin: los montos de negocio se cambian sin desplegar, y con la inflación hay que actualizarlos seguido.
- **Una tabla de cobros aparte** vs **la cuenta del comercio** (`commission_entries`). La cuenta del comercio: en efectivo y por transferencia el comercio cobra la tarifa, igual que cobra el pedido, y la liquidación semanal ya junta esas deudas.

## Decisión
- **Configuración:** tabla `service_fee_settings` de una fila, con el monto y la fecha desde la que se cobra (migración 0042).
  - Sin fecha, o con una fecha futura, no se cobra.
  - La migración la deja en $300 sin fecha: no cambia nada hasta que el admin elija desde cuándo.
  - `GET` y `PUT /v1/admin/service-fee`, con auditoría.
- **Pedido:** columna `service_fee_minor`, congelada al crearlo.
  - El total es: subtotal − descuentos + envío + tarifa.
  - La cotización del checkout la devuelve aparte, para mostrarla en el resumen.
  - No entra en la base de la comisión, ni la cubren las promos.
- **Cobro:**
  - Con tarjeta, va en el `application_fee` del split, junto con la comisión.
  - En efectivo o transferencia, al completarse el pedido entra a la cuenta del comercio como asiento `SERVICE_FEE`, uno por pedido.
  - Un pedido rechazado o cancelado no la debe.
- **Pantallas:**
  - El cliente la ve como «Tarifa de servicio» en el checkout y en el detalle del pedido.
  - El comercio la ve en el detalle del pedido, aclarando que es de Pedilo.
  - El admin la edita en «Tarifas».

## Consecuencias
- El repartidor cobra en efectivo el total con la tarifa incluida, y el comercio se la debe a Pedilo en la liquidación.
- Si el monto cambia, los pedidos ya hechos conservan su tarifa.
- Pendiente: los planes de los comercios (mes 4), y si la tarifa va a ser distinta por ciudad.
