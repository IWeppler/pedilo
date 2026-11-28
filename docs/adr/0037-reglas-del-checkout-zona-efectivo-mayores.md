# 0037 — Reglas del checkout: zona por distancia, «¿Con cuánto pagás?» y productos +18

- **Estado:** Aceptada
- **Fecha:** 2026-11-28

## Contexto
Tres tareas P0 del backlog. **4.9:** las zonas de envío eran solo un nombre y una tarifa, y el cliente elegía la suya de una lista, así que nada impedía pedir desde fuera del alcance (la SPEC §17 dejaba abiertos polígonos o radios). **5.5:** con efectivo, el vuelto se pedía en la nota. **3.5:** la venta de alcohol necesita un aviso en el producto y la confirmación de mayoría de edad.

## Opciones consideradas
- **Polígonos** vs **radio desde el local**. Radio: en una ciudad chica alcanza con «hasta 2 km», «hasta 5 km», el comercio lo carga sin dibujar en un mapa y se calcula igual en la app y en la API. Los polígonos quedan para cuando una ciudad lo pida.
- **Radio obligatorio** vs **opcional por zona**. Opcional: una zona sin radio sigue funcionando como antes (el cliente la elige), así los comercios que ya cargaron zonas no se rompen.
- **Sin el punto del cliente: dejar pedir** vs **pedirlo**. Pedirlo, solo si el comercio usa radios: sin el punto no hay forma de saber si llega.
- **«¿Con cuánto pagás?» obligatorio** vs **opcional**. Opcional, con «Justo» y montos redondos sugeridos. Si se indica, tiene que cubrir el total.
- **Validar la edad con DNI en la app** vs **confirmación y DNI al entregar**. Confirmación al pedir y aviso al comercio y al repartidor para que pidan el DNI.

## Decisión
- **Zonas** (`delivery_zones.max_distance_m`): radio opcional en metros, de 100 m a 30 km, desde la sucursal. Se aplica si la sucursal tiene ubicación. La regla es `zonesForDropoff` (@pedilo/domain): con radios, valen las zonas que llegan al punto marcado, de la más chica a la más grande. La API responde 409 con `reason` LOCATION_REQUIRED (falta el punto), OUT_OF_ZONE (ninguna zona llega) o WRONG_ZONE (la elegida no llega). La app elige sola la zona que corresponde, pide marcar la casa si falta y, fuera de alcance, ofrece cambiar de dirección o retirar en el local. En el panel, la zona tiene «Hasta cuántos km» y el local, sus coordenadas (como las copia Google Maps).
- **Efectivo** (`orders.cash_pays_with_minor`): fila «¿Con cuánto pagás?» con «Justo», hasta tres montos redondos y otro monto. Error 400 si no cubre el total. El comercio ve «Paga con $X · vuelto $Y» y el repartidor lo recibe en las indicaciones del reparto.
- **+18** (`products.age_restricted`, `orders.age_confirmed`): el comercio marca el producto. La app muestra «+18» en el menú y en la ficha, y el pedido pide «Confirmo que soy mayor de 18 años». La API responde 409 AGE_CONFIRMATION_REQUIRED si falta. El comercio y el repartidor ven «pedí el DNI al entregar».

## Consecuencias
- La distancia es en línea recta, no por calle: un radio de 2 km puede ser algo más de recorrido real.
- Las direcciones guardadas sin punto en el mapa tienen que marcarlo para pedir envío a un comercio con radios.
- Pendiente: polígonos por barrio, comprobante de edad en la entrega y mostrar el vuelto en la pantalla del pedido del cliente.
