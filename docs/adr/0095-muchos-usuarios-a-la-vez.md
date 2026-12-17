# 0095 — Muchos usuarios a la vez y fotos livianas

- **Estado:** Aceptada
- **Fecha:** 2026-12-17

## Contexto
Simulamos una noche de pedidos contra la API real con Postgres: clientes que abren el inicio, miran comercios, cotizan y piden; comercios que reciben y avanzan pedidos; repartidores que reciben ofertas, aceptan y entregan. Con 25 clientes a la vez el inicio tardaba 16 s, y con 150 la API dejaba de responder. Las consultas ya eran rápidas (ADR 0094): el problema era la cantidad de consultas repetidas y las pocas conexiones a la base. Además las fotos tenían un solo tamaño, grande, aunque en las listas se ven chicas.

## Decisión
- **Las respuestas públicas se comparten unos segundos** (`lib/public-cache.ts`): menú del comercio 5 s, lista de comercios y ofertas 10 s, platos, populares, banners, rubros y ciudades 30 s. En memoria de la máquina, solo respuestas 200. Cotizar y crear el pedido no pasan por acá: precios, stock y horarios se validan siempre al momento.
- **El usuario de cada token se recuerda 10 s** (`auth-plugin.ts`). Una suspensión o un cambio de rol tarda como mucho eso.
- Las dos están apagadas en desarrollo y en los tests (`shortCache`).
- **Límites por cuenta o por pedido, no por IP**: con datos móviles muchos clientes comparten la misma IP y se bloqueaban entre ellos. `ORDER_RATE_LIMIT_PER_IP` pasó a llamarse `ORDER_RATE_LIMIT_PER_CUSTOMER`.
- **Avisos push de a 10 a la vez** (antes de a uno) y los del canal en vivo en una sola consulta.
- **La app del repartidor** consulta las ofertas cada 30 s si el canal en vivo está abierto, y cada 8 s si no. Las dos apps cortan y reconectan el canal si pasan 70 s sin latido.
- **Fotos en dos tamaños**: producto 1200 y 480 px, logo 512 y 192, portada 1600 × 640 y 640 × 256. La grande termina en `.l.webp` y la chica en `.s.webp`; `thumbnailUrl` (`@pedilo/domain`) da la chica. No cambia la base ni el contrato. Las fotos anteriores siguen con una sola.
- **De a dos fotos procesándose a la vez** y con un tope de resolución, para no quedarse sin memoria.
- **El panel achica la foto en el navegador** antes de subirla: Vercel rechaza cuerpos de más de 4,5 MB, así que una foto de 5 a 8 MB fallaba.
- **Los menús de más de 80 productos** se dibujan a medida que se baja.
- **El reporte de clientes** lee desde el primer mes del período; de lo anterior solo averigua si cada cliente ya había comprado.
- **Comprobantes y fotos de reclamos: 60 días** (`claims/photo-retention.ts`). El comprobante desde que se sube; las fotos desde que se cierra el reclamo. Mientras haya un reclamo abierto no se borra nada de ese pedido. Se borra solo la imagen: el pedido, el pago y el reclamo quedan.

## Consecuencias
- Un cambio de menú puede tardar 5 s en verse en la app, y una pausa del comercio hasta 10 s en la lista.
- El límite pasa a ser el procesador del servidor, no la base: más conexiones no mejoran. Para crecer, una máquina más grande. Con dos máquinas, cada una tiene su propia memoria y sus propios límites.
- **Pendiente:** las fotos que sube el cliente viajan en su tamaño original.
