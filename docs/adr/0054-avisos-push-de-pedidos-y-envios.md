# 0054 — Avisos push del pedido al cliente y de sus envíos al repartidor

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
El cliente se enteraba del estado de su pedido solo si tenía la app abierta, o por mail (ADR 0032) cuando lo aceptaban o lo cancelaban. Nunca se enteraba de que salió, de que el repartidor estaba llegando ni de que estaba listo para retirar.

Al repartidor solo le llegaban las ofertas (ADR 0025). Si el comercio cancelaba un envío que él ya había tomado, se enteraba en el local.

La base ya existía: un outbox con Expo Push para el cliente (el celular registrado en cada pedido, ADR 0020) y para el repartidor.

## Decisión
- **Cliente:** aviso `ORDER_STATUS`, en la misma transacción que el cambio de estado.
  - Cuándo: aceptado, listo para retirar, en camino, el repartidor está llegando (`ARRIVING_DROPOFF` del reparto), entregado, no se pudo entregar, rechazado, cancelado y vencido.
  - Preparar el pedido, o marcar listo un envío, no se le avisa: no le cambia nada.
  - Si cancela el propio cliente, no se le avisa.
  - Todos usan el tag `order-{id}`: el aviso nuevo reemplaza al anterior en el celular, y uno que todavía no salió se descarta.
  - Con tarjeta, si el pedido no sigue, el aviso dice que se le devuelve el pago.
  - Con la app abierta, el aviso vuelve a traer el pedido al momento.
- **Repartidor:** aviso `DELIVERY_UPDATE`, por un canal de Android propio, «Tus envíos». Las ofertas siguen por el suyo, con prioridad máxima.
  - Se canceló un envío que ya tomó (lo canceló el comercio o se canceló el pedido): que no lo retire. Abre «En curso».
  - El comercio marcó la comida lista y él ya va en camino al local: que puede pasar. Abre «En curso».
  - El comercio registró un pago o que le rindió el efectivo. Abre el perfil, con sus cuentas.
- **Sin cambios en la base:** los tipos de aviso son texto, sin check, y el outbox ya tenía todo lo necesario.

## Consecuencias
- El celular del cliente se registra al abrir el seguimiento del pedido. Los avisos que se encolaron antes salen igual cuando corre el worker, si todavía no vencieron.
- Los mails no cambian: siguen siendo para aceptado, rechazado, vencido y cancelado.
- En Expo Go o en un emulador no hay token: los avisos se descartan como hasta ahora («no registró su celular»).
