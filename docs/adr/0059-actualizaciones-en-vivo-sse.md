# 0059 — Actualizaciones en vivo con SSE

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
Todo se enteraba consultando:
- el tablero del comercio, cada 5 s;
- el seguimiento del cliente, cada 5 a 10 s;
- las ofertas del repartidor, cada 8 s;
- el chat (ADR 0058), cada 4 s.

Un mensaje o un pedido nuevo tardaba hasta esos segundos en aparecer, y cada pantalla abierta hacía consultas aunque no pasara nada. Ya habíamos comparado SSE con WebSockets y servicios externos: SSE alcanza, porque los avisos van de la API a las apps y lo que escriben las apps sigue yendo por la API de siempre.

## Decisión
**El evento es solo un «algo cambió».** Tipos: `orders`, `order`, `chat`, `deliveries` y `offers`, con el id del pedido o del reparto. Quien lo recibe vuelve a pedir el dato a la API de siempre, con sus permisos de siempre. El canal no duplica reglas de visibilidad, y si se pierde un evento, la próxima consulta lo arregla.

**Cómo viaja:**
- Cada cambio hace `pg_notify('pedilo_live', …)` dentro de su transacción (`lib/live-events.ts`). Postgres lo entrega recién al confirmarse, y a todas las máquinas de la API.
- Cada máquina escucha el canal con una conexión propia (`LISTEN`; postgres.js la reconecta) y reparte los eventos a las conexiones SSE abiertas de cada tema.
- Si `LISTEN` no se puede abrir, la API arranca igual: los canales responden 503 y las apps siguen consultando.

**Temas y quién avisa:**
- `merchant:<id>`: pedido nuevo, pedido pagado, cambios de estado del pedido y del envío, mensajes del cliente.
- `order:<id>`: cambios de estado, hora de llegada, repartidor y su ubicación (solo con el pedido en camino), mensajes.
- `courier:<id>`: ofertas, cambios de sus envíos, mensajes.

Los avisos push encolados también disparan el evento, salvo los programados y los del chat, que avisa por su cuenta.

**Canales y permisos:**
- **Cliente:** `GET /v1/public/orders/{id}/live`, con el token del pedido en `x-order-token` (o `?token=` desde un navegador).
- **Comercio:** `GET /v1/merchants/{id}/live?ticket=…`.
  - El `EventSource` del navegador no manda encabezados, y el token de sesión vive en una cookie del panel.
  - El panel pide un **pase de 2 minutos** (`POST /merchants/{id}/live/ticket`, firmado con HMAC) y el navegador se conecta directo a la API.
  - Al conectarse se vuelve a revisar que la persona siga en el comercio.
- **Repartidor:** `GET /v1/courier/live` con su token.

**Conexión:**
- Un latido cada 25 s, porque Fly corta una conexión sin tráfico al minuto.
- Cierre a los 30 min, para volver a revisar permisos. El navegador reconecta solo, y el panel pide un pase nuevo si el anterior venció.
- Al apagar la API se cierran las conexiones, para que reconecten a otra máquina.

**Las apps:**
- **Panel:** un evento dispara el pulso en el momento, con su sonido y su refresco, y trae el chat abierto. Con el canal abierto, el pulso pasa de cada 5 s a cada 60 s.
- **Cliente:** el seguimiento y el chat leen el stream con `expo/fetch`, que sí manda encabezados. Se corta en segundo plano y se reconecta al volver. Con el canal abierto, el seguimiento consulta cada 60 s y el chat cada 30 s.
- **Repartidor:** un solo canal desde las pestañas refresca ofertas, envíos y chats. Sus consultas quedan igual, de respaldo.

## Consecuencias
- Cada máquina de la API usa una conexión más a Postgres, la del `LISTEN`. Con el pooler de Supabase en modo sesión entra en el cupo. Un pooler en modo transacción no sirve para `LISTEN`.
- El navegador del panel se conecta directo a la API: **`CORS_ORIGINS` en Fly tiene que incluir el dominio del panel.** Si no, el panel sigue andando, consultando cada 5 s.
- El panel arma la dirección del canal con `API_PUBLIC_URL`, o con `API_URL` si no está. Tiene que ser la URL pública de la API.
- Sin Redis ni servicios nuevos. Si algún día hace falta más volumen, se cambia el transporte, no los eventos.
- Las apps necesitan una versión nueva. Las versiones viejas siguen consultando como antes.
