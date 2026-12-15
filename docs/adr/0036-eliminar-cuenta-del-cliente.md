# 0036 — Eliminar la cuenta del cliente

- **Estado:** Aceptada
- **Fecha:** 2026-11-28

## Contexto
Apple y Google exigen que una app con cuentas permita eliminarlas desde la app (backlog 1.7). La cuenta del cliente (ADR 0026) tiene perfil, direcciones (ADR 0034), pedidos, calificaciones (ADR 0031), avisos y emails pendientes, y vive también en Supabase Auth. Los pedidos son parte de la contabilidad del comercio y de la comisión de Pedilo (ADR 0013, 0033), así que no pueden desaparecer.

> Los repartidores también pueden borrar su cuenta desde su app: [ADR 0078](0078-ubicacion-sin-permiso-permanente-y-privacidad.md).

## Opciones consideradas
- **Borrar los pedidos** vs **anonimizarlos**. Anonimizarlos: el comercio y la liquidación los necesitan; sin nombre, teléfono, dirección, notas ni vínculo con el usuario dejan de ser datos personales.
- **Borrar las calificaciones** vs **dejar las estrellas sin comentario**. Dejar las estrellas: el promedio no cambia de golpe y el comentario, que puede tener datos, se va.
- **Permitirlo con un pedido en curso** vs **esperar a que termine**. Esperar: el comercio y el repartidor necesitan el teléfono y la dirección mientras el pedido está activo.
- **Cualquier cuenta** vs **solo clientes**. Solo clientes: las cuentas de comercio, repartidor o admin tienen liquidaciones y repartos atados, y se dan de baja con soporte.
- **Doble confirmación con diálogos del sistema** vs **en la misma pantalla**. En la misma pantalla: primero se explica qué se borra y qué queda, después «Sí, eliminar mi cuenta».

## Decisión
- **`DELETE /customer/me`**: en una transacción, anonimiza los pedidos del cliente y sus repartos, borra los tokens de push de esos pedidos y los emails pendientes, quita los comentarios de sus calificaciones y borra el usuario (perfil y direcciones en cascada). Queda en la auditoría sin datos personales. Después borra el usuario en Supabase Auth con `SUPABASE_SECRET_KEY`.
- **409** con `reason` ACTIVE_ORDERS (pedido en curso) o ACCOUNT_HAS_ROLES (comercio, repartidor o admin). **503** con ACCOUNT_DELETION_UNAVAILABLE si falta la clave de Supabase, sin tocar nada, o AUTH_DELETE_FAILED si la base quedó limpia pero falló Supabase: se puede reintentar, porque con el token vigente el usuario se vuelve a crear vacío y se borra de nuevo.
- **App**: «Cuenta» → «Eliminar cuenta», pantalla con lo que se borra y lo que queda, y la confirmación. Al terminar se vacían el carrito y los pedidos guardados en el teléfono y se cierra la sesión.

## Consecuencias
- Los pedidos de una cuenta borrada muestran «Cuenta eliminada» y «Dirección eliminada».
- Las fotos de reclamos ya cerrados se conservan como prueba del reclamo.
- Si el cliente vuelve a entrar con el mismo email, es una cuenta nueva, sin historial.
