# 0067 — Avisos de incidencias del reparto al comercio

- **Estado:** Aceptada
- **Fecha:** 2026-12-10

## Contexto
El repartidor puede dejar un envío antes de retirarlo («No puedo hacerlo») o avisar que no lo pudo entregar, siempre con un motivo. El comercio se enteraba solo si tenía el tablero abierto: el pedido quedaba esperando un repartidor que no iba a llegar, o la comida volvía sin que nadie la esperara.

El chat ya tenía sus avisos push en las tres partes (ADR 0058). Las incidencias eran lo único del reparto que no avisaba.

## Decisión
- Aviso nuevo `DELIVERY_INCIDENT`, por Web Push a los navegadores del comercio. Sale en la misma transacción que el cambio de estado del reparto.
- **El repartidor dejó el envío** (`COURIER_CANCELLED`): «Juan dejó el envío» con el código del pedido, con el motivo y que lo vuelva a publicar para que lo tome otro.
- **No se pudo entregar** (`DELIVERY_FAILED`): «No se pudo entregar» con el código del pedido, con el motivo, si no cobró el efectivo y que coordine la devolución del pedido.
- Solo cuando lo hace el repartidor. Lo que hace el comercio o el sistema no le avisa al comercio.
- El aviso abre el tablero de pedidos. Usa el tag `delivery-incident-{reparto}`: uno nuevo reemplaza al anterior del mismo envío.
- Sirve también para los envíos sin pedido, porque el aviso va por el comercio del reparto.
- El cliente ya recibía «no se pudo entregar» por `ORDER_STATUS` (ADR 0054). Si el repartidor deja el envío no se le avisa, porque el pedido sigue.

## Consecuencias
- Sin cambios en la base ni en la API: los tipos de aviso son texto y el outbox ya tenía lo necesario.
- Sin una suscripción de Web Push del comercio el aviso se descarta, como los demás.
- Queda para más adelante avisar también al admin de los envíos que no se pudieron entregar.
