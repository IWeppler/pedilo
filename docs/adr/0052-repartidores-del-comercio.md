# 0052 — Repartidores del comercio: 90 segundos de prioridad

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
Muchos comercios ya tienen su propio repartidor. Hoy, al pedir repartidor, la oferta va a todos los de la ciudad (ADR 0014), y el suyo compite con el resto por el mismo pedido.

El comercio quiere que el pedido lo tome primero su repartidor, sin dejar de tener a los demás de respaldo.

## Opciones consideradas
- **Asignación directa** al repartidor del comercio, sin oferta. Descartada: no sabemos si está libre, en la calle o con otro pedido. Una oferta que él acepta lo confirma.
- **Oferta solo para el equipo**, sin pasar nunca al resto. Descartada: si el repartidor no está, el pedido se queda sin salir.
- **Prioridad por un rato y después para todos.** Elegida, con 90 segundos: alcanzan para que el repartidor vea el aviso y acepte, y el pedido no se demora si no puede.
- **Sumarlo por teléfono** vs **elegirlo de una lista**. Por teléfono: el comercio ya lo tiene, y no le mostramos a nadie la lista de repartidores de la ciudad.

## Decisión
- **Base:** tabla `merchant_couriers` (comercio, repartidor), y `deliveries.priority_until` (migración 0045).
- **Equipo:** el dueño suma un repartidor por teléfono y lo saca desde «Repartidores».
  - Tiene que estar aprobado y trabajar en una ciudad donde el comercio tiene local.
  - El teléfono se compara por los últimos 10 dígitos, así que «3491 400-111» y «+54 9 3491 400111» son el mismo.
- **Oferta:** al publicarla (o al volver a ofertarla), si alguien del equipo puede tomarla, queda solo para el equipo durante 90 segundos (o hasta que vence, si es antes).
  - El equipo recibe el aviso al momento, con el título «Para vos primero».
  - El resto recibe el aviso cuando termina la prioridad (el outbox lo manda a esa hora) y recién ahí la ve.
  - Si alguien de afuera intenta aceptarla antes, recibe 409 `OFFER_RESERVED`.
  - Si todos los del equipo la rechazan, la prioridad termina en ese momento y los avisos salen enseguida.
- **Panel:** la sección «Tus repartidores» en «Repartidores», y en el pedido «primero a tu equipo» mientras dura la prioridad.
- **App del repartidor:** la marca «Para vos primero» en la oferta, y en el perfil de qué comercios es repartidor.

## Consecuencias
- El repartidor del equipo sigue siendo un repartidor de Pedilo: acepta la oferta, se registra el reparto y la cuenta con el comercio es la misma (ADR 0016).
- Respeta lo que ya filtra la oferta: la tarifa mínima del repartidor, que esté disponible y que no la haya rechazado.
- No cambia qué ofertas ve un repartidor del equipo de otros comercios: sigue viendo todas las de su ciudad, como cualquier repartidor.
- Los 90 segundos son fijos en el código (`PRIORITY_WINDOW_MS`). Si hace falta cambiarlos por comercio o ciudad, pasan al admin.
