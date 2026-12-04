# 0058 — Chat del pedido

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
El cliente no tenía cómo avisarle algo al repartidor («ya bajo», «tocá el 2B») ni preguntarle al comercio («¿cuánto falta?»). Publicar el teléfono o el WhatsApp del repartidor quedó descartado. Además, un número a la vista facilita arreglar el próximo pedido por fuera de Pedilo (control de fugas, ADR 0038).

## Decisión
**Dos conversaciones por pedido, separadas:**
- **Cliente ↔ comercio:** desde que el comercio recibe el pedido (no mientras espera el pago) hasta que termina.
- **Cliente ↔ repartidor de Pedilo:** desde que el repartidor toma el envío hasta que lo entrega. Cada conversación queda atada a ese repartidor: si el envío se reasigna, el nuevo empieza de cero y el anterior ya no la ve.
- Cada parte ve solo su conversación. El comercio no lee la del repartidor.
- Terminado el pedido (o el envío), la conversación queda para leer y escribir da 409 `CHAT_CLOSED`. Para problemas está «Tengo un problema» (reclamos, ADR 0020).

**Contenido:** solo texto, hasta 500 caracteres, y respuestas de un toque según quién escribe (`CHAT_QUICK_REPLIES` en `@pedilo/domain`). Sin fotos en el MVP.

**Datos de contacto ocultos** (`hideContactData` en `@pedilo/domain`):
- Teléfonos (7 o más dígitos, con espacios, guiones o puntos), mails, links, dominios sueltos (`wa.me/…`, `algo.com.ar`) y usuarios de redes (`@cuenta`) se reemplazan por «[dato oculto]» antes de guardar.
- El mensaje queda marcado (`hidden`) y la app explica por qué.
- Direcciones, precios y horarios pasan sin cambios.

**Avisos y «sin leer»:**
- Cada parte tiene una marca de hasta dónde leyó (`order_chat_reads`). Abrir la conversación la marca como leída.
- Hay **un aviso push por tanda**: el primer mensaje sin leer avisa, y los siguientes no, hasta que la otra parte lea. Avisos con el mismo tag se reemplazan.
  - Al cliente le llega por Expo y abre el chat.
  - Al comercio, por Web Push al tablero (`?chat=<pedido>` abre el chat).
  - Al repartidor, por Expo, y abre el chat de ese reparto.
- El seguimiento del cliente trae `chat.merchant` y `chat.courier` (si se puede escribir y cuántos sin leer). El tablero del comercio y la lista del repartidor traen `chatUnread`. Un mensaje nuevo cambia la versión del pulso del tablero, así que el tablero se refresca solo.

**Por ahora la conversación se consulta cada 4 s mientras está abierta.** Con SSE va a llegar al instante sin cambiar la API de escritura.

**Baja de cuenta (ADR 0036):** los mensajes de los pedidos del cliente se borran con el resto de sus datos.

## Consecuencias
- Tablas nuevas `order_messages` y `order_chat_reads` (migración 0049). Se borran en cascada con el pedido.
- El filtro es heurístico: alguien que escriba el número en letras («tres cuatro nueve…») pasa. Alcanza para el uso normal y deja claro que el trato va por Pedilo.
- Un número de 7 o más dígitos que no sea un teléfono (p. ej. dos precios seguidos sin separador) también se oculta. Es preferible a dejar pasar un teléfono.
- El comercio sigue viendo el teléfono del cliente en el tablero, y el repartidor el del destinatario: eso no cambia. Lo que no se publica nunca es el teléfono del repartidor.
- Las apps necesitan una versión nueva.
