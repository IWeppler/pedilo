# 0096 — Permisos probados ruta por ruta

- **Estado:** Aceptada
- **Fecha:** 2026-12-17

## Contexto
Cada módulo probaba sus permisos por su lado. Con cerca de 250 rutas, una nueva podía quedar sin control y nadie se enteraba.

## Decisión
- **`test/permissions.test.ts` recorre el contrato** y llama a cada ruta como alguien que no corresponde: sin sesión, dueño de otro comercio, cliente, repartidor y empleado. También manda ids de otro comercio en la dirección y en los datos. Una ruta nueva queda cubierta sola; si el empleado la puede usar, hay que agregarla a `operatorCanWrite`.
- **Los registros y Sentry no guardan los parámetros de la dirección**: ahí viajan el token de un pedido, el pase del tablero y la dirección que busca el cliente.
- **La clave de un intento de pago vale para un solo pedido**: con la de otro responde 409 `PAYMENT_MISMATCH`.
- **Límite por IP en los contadores públicos** de banners y ofertas (600 por minuto) y en la vuelta de Mercado Pago (60 cada 10 minutos).

## Consecuencias
- Un empleado (`OPERATOR`) puede leer ventas, ganancias y facturación, y registrar pagos a repartidores. Todavía no hay forma de sumar empleados: revisarlo antes de habilitarla.
- El token de un pedido sigue viajando en la dirección del canal en vivo, porque el navegador no permite encabezados ahí.
