# ADR 0082: App de repartidores que funciona sin señal

Estado: aceptado
Fecha: 2026-12-15

## Contexto

La app fallaba en la calle. Si se cerraba sin señal, se perdía la dirección del cliente. Después de marcar un
cambio sin señal no se podía seguir, y un pedido a medio cortar trababa la cola. El mapa buscaba «San Martín
850» sin ciudad, y el aviso de PIN incorrecto quedaba fuera de la pantalla.

## Decisión

- **Perfil y envíos en curso guardados en el teléfono**, por cuenta y hasta 24 horas. Se reescriben con cada
  respuesta, así que una dirección entregada desaparece, y se borran al cerrar sesión.
- **La sesión no se da por perdida por falta de señal.** Se recuerda quién entró; solo se vuelve al ingreso si
  Supabase rechaza la sesión.
- **Se puede seguir marcando sin señal.** La pantalla muestra el último cambio guardado en el teléfono. Si el
  servidor rechaza uno, se descartan los siguientes de ese envío, que dependían de él.
- **Los pedidos se cortan a los 20 segundos** y se reintentan. Cada cambio lleva su `eventId`: no se duplica.
- **Doble toque:** tras marcar un cambio, los botones esperan 1,5 segundos.
- **Cómo llegar:** la API manda `city` y `pickup.location`. Se va al punto exacto o, si falta, a la dirección con
  su ciudad. A pie, la ruta es caminando; en bici elige Google Maps.
- **El vuelto y el DNI van aparte** de las indicaciones. Viajan en el mismo texto, que arma y separa
  `packages/domain`, para no migrar la base.
- **El rechazo se ve en la tarjeta del envío**, al lado del PIN, y queda hasta cerrarlo o volver a intentar.

## Consecuencias

- Sin señal no se puede comprobar el PIN. La app lo avisa, pero el repartidor puede irse con uno mal cargado.
- El nombre, la dirección y el teléfono del cliente quedan en el teléfono mientras dura el envío.
- Con la API anterior la app funciona, pero el mapa busca sin ciudad hasta publicar la nueva.
