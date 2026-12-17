# ADR 0086: Pagos listos para la prueba real

Estado: aceptado
Fecha: 2026-12-16

## Contexto

Mercado Pago está programado desde el ADR 0021, pero en producción nunca se conectó una cuenta ni se hizo un
pago. Al revisarlo antes de la primera prueba real aparecieron tres problemas.

## Decisión

- **Payment Brick en vez de Card Payment Brick.** El segundo solo acepta tarjetas: el saldo de Mercado Pago no
  aparecía aunque creáramos la preferencia. Con saldo, el formulario lleva a Mercado Pago y vuelve a `/pay`.
  Se ofrece solo el saldo (`wallet_purchase`), sin cuotas sin tarjeta.
- **El comercio se desconecta solo si quitó el permiso** (un 400 que no sea por las credenciales de Voyya).
  Con un corte, un límite de pedidos o credenciales mal cargadas se sigue con el permiso vigente. Si ya venció,
  el cobro responde `MP_UNAVAILABLE` y el comercio sigue conectado.
- **Los permisos se renuevan solos** (worker `mp-token-renewal`, cada 6 horas). Antes se renovaban al cobrar:
  un comercio que pasaba semanas sin vender con tarjeta los dejaba vencer.
- **Se buscan los pagos que nadie avisó** (worker `payment-reconcile`, cada minuto). Se pregunta por los pedidos
  con un pago empezado: cada minuto mientras esperan, cada 15 si ya cerraron, y hasta 24 horas después.
  Un pago aprobado confirma el pedido o, si ya había cerrado, se devuelve solo.

## Consecuencias

- Migración `0071_revision_de_pagos`: columna `payments.checked_at`.
- Cada pago abandonado genera unas 120 consultas a Mercado Pago en un día. Alcanza para el piloto; con más
  volumen conviene espaciarlas.
- La página la sirve la API: el cambio del formulario no necesita una versión nueva de la app.
- Falta probar con cuentas de prueba, y en un celular, que volver de Mercado Pago cierre la pantalla de pago.
