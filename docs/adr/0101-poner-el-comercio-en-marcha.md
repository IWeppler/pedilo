# ADR 0101: Poner el comercio en marcha y elegir quién reparte

Estado: aceptado
Fecha: 2026-12-18

## Contexto

Con el comercio aprobado, lo que le faltaba para atender bien estaba repartido: conectar Mercado Pago estaba en Perfil
y solo se avisaba si la plataforma lo exigía. Los avisos con sonido se prendían en otra parte, y no había dónde decir
quién hace los envíos. Hasta ahora el comercio pedía repartidor pedido por pedido (ADR 0014, 0052).

## Decisión

- **Guía "Poné tu comercio en marcha"** arriba de Mi comercio, con el comercio aprobado. Son cuatro pasos y un cierre;
  cada paso se marca solo con lo que el comercio ya hizo:
  1. Catálogo: al menos un producto a la venta.
  2. Mercado Pago: cuenta conectada. También queda listo si el comercio está exceptuado (ADR 0071) o si el cobro con
     tarjeta no está habilitado en Voyya.
  3. Avisos con sonido: prendidos en este dispositivo (ADR 0099). Valen por dispositivo, así que en uno nuevo este
     paso vuelve a aparecer.
  4. Quién reparte: una elección guardada, o solo retiro en el local.
  5. Cierre: "¡Felicitaciones! … listo para que {ciudad} lo conozca". Queda hasta que el comercio lo cierra; se
     recuerda en el navegador.
- Al lado de "Mi comercio", en el menú, un contador muestra los pasos que faltan.
- **Quién reparte** (`merchants.delivery_couriers`, `PUT /merchants/:id/delivery-couriers`, solo el dueño):
  - Al marcar **listo** un pedido con envío se pide repartidor solo, si no había uno pedido:
    - `OWN` (Solo los míos): la oferta es solo para los repartidores del comercio durante toda su duración
      (`deliveries.team_only`). No se abre a los demás ni siquiera si el equipo la rechaza. Si el comercio no tiene
      repartidores en la app, no se pide nada y los manda por su cuenta. Volver a ofertar desde el pedido la abre a
      todos, con la regla de siempre: es la salida si nadie del equipo la toma.
    - `BOTH`: primero 90 segundos para los del comercio y después para los de la ciudad (ADR 0052).
    - `VOYYA` (Solo los de Voyya): a los de la ciudad.
  - `null` significa que no eligió: todo sigue a mano, como antes.
- Se pide al marcar listo y no al aceptar, para que el repartidor no espere en el local. El comercio puede pedirlo
  antes a mano, como siempre.
- La elección se cambia desde Repartidores.

## Consecuencias

- Los comercios que no eligen no cambian de comportamiento.
- Con `VOYYA` o `BOTH`, la tarifa y la duración de la oferta son las de siempre: el envío que pagó el cliente y 10
  minutos.
- Los pedidos fuera del horario de los repartidores, cuando hay pocos conectados, se resuelven del lado del repartidor.
  No es parte de esta decisión.
