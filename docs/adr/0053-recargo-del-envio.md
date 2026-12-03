# 0053 — Recargo del envío por lluvia o demanda

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
Con lluvia, o en un pico de pedidos, los repartidores no salen por la tarifa de siempre. El comercio termina subiéndola a mano con «Subir a $X», y el pedido se demora.

No queremos que la tarifa suba sola cuando nadie acepta: los repartidores aprenderían a esperar para cobrar más.

## Opciones consideradas
- **Suba automática por demora.** Descartada por eso mismo.
- **Recargo en una línea aparte** («Envío $1.500 + $450 por lluvia»). Descartada: el cliente ve directamente el envío más caro, sin un cargo extra para explicar.
- **Monto fijo** vs **porcentaje**. Porcentaje: sirve igual para envíos únicos y para envíos por zona con precios distintos.
- **Lo paga el comercio** vs **lo paga el cliente**. El cliente, en el envío. El comercio no pone plata y se lo pasa entero al repartidor.

## Decisión
- **Admin:** en «Tarifas», por ciudad, se prende un recargo con motivo (lluvia o demanda), porcentaje (1 a 200) y duración (de 1 a 24 horas). Se puede cambiar o apagar en cualquier momento, y se apaga solo al terminar. Queda en la auditoría.
- **Base:** tabla `delivery_surcharges` (una fila por ciudad) y `orders.delivery_surcharge_minor` (migración 0046).
- **Precio:** mientras está vigente, el envío de cada zona de la ciudad sube ese porcentaje, redondeado para arriba a $50.
  - Se aplica en un solo lugar (las sucursales públicas), así que el menú, la cotización y el pedido muestran el mismo precio.
  - Un envío de $0 sigue en $0: lo regala el comercio.
- **Pedido:** `delivery_fee_minor` ya trae el recargo, y `delivery_surcharge_minor` guarda cuánto fue, para reportes. El cliente no lo ve aparte.
- **Repartidor:** la tarifa sugerida sale del envío del pedido (ADR 0014), así que sube sola.

## Consecuencias
- Si el comercio tiene una promo de envío gratis (ADR 0051), regala también el recargo: el envío que cubre es el que figura en el pedido.
- Un pedido programado lleva el recargo que estaba vigente cuando se hizo, no el del momento de la entrega.
- Por ahora no hay recargos automáticos (por clima o por cantidad de pedidos): los prende una persona.
