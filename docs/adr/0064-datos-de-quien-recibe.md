# 0064 — Nombre y teléfono de quien recibe

- **Estado:** Aceptada
- **Fecha:** 2026-12-07

## Contexto

El cliente puede elegir la dirección de otra persona, pero el despacho usaba siempre el nombre y teléfono de quien hizo el pedido. El destinatario quedaba indicado solamente en notas libres.

## Decisión

En el checkout de pedidos con envío se agrega «¿Quién recibe?»: «Yo» por defecto y «Otra persona», que pide nombre y teléfono. Ambos datos son obligatorios al elegir otra persona. Al pasar a retiro, esos datos no se envían y no bloquean la confirmación.

El pedido conserva `customer` como identidad del comprador y agrega `recipient` opcional, guardado como snapshot independiente en `orders.recipient`. La API valida nombre y teléfono, y rechaza un destinatario en pedidos con retiro. Los pedidos anteriores y los pedidos para uno mismo mantienen `recipient: null` y usan el contacto del comprador al despachar.

El destinatario aparece en el seguimiento del cliente, el panel y el ticket del comercio. Al pedir un repartidor, el despacho copia el contacto de quien recibe. La app del repartidor ya muestra y permite llamar a ese contacto cuando se le asigna el viaje; las ofertas públicas conservan oculta esa información.

Estos datos no modifican el perfil ni la dirección guardada. La eliminación de cuenta también elimina el contacto del destinatario junto con el resto de los datos personales del pedido. El PIN de entrega conserva el funcionamiento actual.

## Consecuencias

Aplicar la migración `0053_destinatario_del_pedido.sql` antes de publicar la API; luego actualizar la app de clientes y el panel del comercio. No se necesita cambiar la app del repartidor.

Las pruebas de integración verifican validación, persistencia, seguimiento, reintentos con la misma clave, compatibilidad con pedidos propios, anonimización y la transmisión del contacto al repartidor asignado sin exponerlo en ofertas.
