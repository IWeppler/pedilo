# 0057 — Hora estimada de llegada y seguimiento con mapa

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
El cliente no sabía cuándo llegaba su pedido: solo veía un «35–50 min» en el menú, antes de pedir. El seguimiento era una lista vertical de estados. El mapa aparecía recién con el repartidor en camino, y el título decía el estado técnico («En preparación») aunque supiéramos que el repartidor ya iba al local. Lo comparamos con el flujo de envío de DoorDash.

## Decisión
**Hora estimada** (`@pedilo/domain/eta`):
- Es una franja que se guarda en el pedido (`eta_from` y `eta_to`, migración 0048) y se recalcula en cada etapa:
  - **Al pedir y al aceptar:** preparación + viaje de 10 a 20 min. Para retiro, preparación + una franja de 10 min. La preparación es la que carga el comercio, con la demora de la pausa (ADR 0056); si no la cargó, se usan 25 min.
  - **Listo:** 5 min para que llegue el repartidor + viaje de 5 a 15 min. Para retiro, «ya».
  - **En camino:** de 5 a 15 min.
  - **Programado:** su franja de 30 min, hasta que sale.
- **«Con demora»:** la primera franja queda como la prometida (`eta_promised_to`). El pedido viene con demora si la franja actual termina más de 5 min después de la prometida, o si pasaron más de 5 min del final de la franja.
- La API la entrega como `eta: { from, to, late }`, o `null` si el pedido terminó o espera el pago.
- **Más adelante:** ponderar con el historial por rubro o local y por día y hora. Un kiosco no tarda como un restaurante, ni un lunes a las 23 como un viernes a las 21. Mientras tanto, la función del dominio es el único lugar a cambiar.

**Seguimiento** (app del cliente):
- **Mapa arriba**, con el local (`branchLocation`, nuevo en el pedido del cliente), la casa (el punto que marcó) y el repartidor cuando comparte su ubicación. Debajo, una hoja con:
  - el comercio y el código;
  - un **título según lo que está pasando**: «Están preparando tu pedido», «Juan va a buscar tu pedido», «Juan está llegando al local», «Juan va hacia vos», «Juan está llegando», «¡Llegó tu pedido!»;
  - la franja con «A tiempo» o «Con demora»;
  - una **barra horizontal de 4 pasos** con ícono;
  - una línea de detalle.
- **Tarjeta del repartidor:** primer nombre, ★ promedio de los clientes (desde 5 calificaciones), cantidad de entregas y vehículo. **Nunca su teléfono.** El contacto va a ser por el chat por pedido.
- **El detalle del pedido viene cerrado.** Terminado, muestra «Llegó a las 21:26».
- En web, o sin ubicaciones cargadas, la pantalla queda sin mapa.

## Consecuencias
- Los pedidos anteriores a la migración no tienen franja: se ven sin hora hasta su próxima etapa.
- La estimación es gruesa y fija para un pueblo chico. No usa la distancia ni el tráfico.
- La app necesita una versión nueva.
- Fuera de alcance: propinas (no se cobran), contacto directo con el repartidor (va por el chat) y repartos con varias paradas (después del MVP).
