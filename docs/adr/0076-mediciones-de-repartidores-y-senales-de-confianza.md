# 0076 — Mediciones de repartidores y señales de confianza

- **Estado:** Aceptada
- **Fecha:** 2026-12-14

## Contexto
Antes de sumar IA para detectar problemas (ADR 0075 y siguientes), hay que medirlos. Al revisar el sistema aparecieron estos huecos:

- **Tiempos:** el reporte de operación medía «de listo a entregado» como una sola etapa, así que la espera hasta que un repartidor retira el pedido quedaba mezclada con el viaje. Por comercio no estaba el tiempo total y por repartidor no había nada, aunque los envíos guardan cuándo se aceptaron, retiraron y entregaron, el historial y los rechazos.
- **Calificaciones del repartidor:** se guardaban (ADR 0044), pero no aparecían en ningún reporte.
- **Datos de contacto en el chat:** el chat los tapa y marca el mensaje (`hidden`, ADR 0058), pero nadie miraba esa marca.
- **Pedidos por fuera de la plataforma:** no había ninguna señal.
- **Abuso de promos:** el límite por cliente y la bienvenida se controlan por cuenta, así que con un mail nuevo se vuelven a usar.
- **Pagos:** los contracargos quedaban como estado del pago, sin que nadie los viera.

## Decisión
Se suman reportes al admin. Igual que el resto de las métricas, se calculan desde los datos que ya existen, sin tablas nuevas ni migraciones.

### Operación (`/admin/reports/operations`, también el reporte de calidad del comercio)
- `times.waitForCourier`: de listo a retirado por el repartidor. `times.trip`: de retirado a entregado. Solo los envíos por la app; `delivery` queda igual.
- Por comercio: `medianTotalMinutes` (de pedido a completado) y `medianWaitForCourierMinutes`.

### Repartidores (`/admin/reports/couriers`, pestaña «Repartidores»)
- Cada hecho cuenta el día en que pasó, según el historial del envío: aceptados, entregados, entregas fallidas y soltados (aceptó y después tocó «No puedo hacerlo»). Los rechazos de ofertas se cuentan aparte; rechazar no penaliza, pero muchos rechazos pueden querer decir que la tarifa no le cierra.
- Tiempos (mediana y p90): de publicada la oferta a aceptada, de aceptada a retirada y el viaje.
- Calificación promedio, de clientes y de comercios.
- Por repartidor: todo lo anterior y el porcentaje de soltados.

### Confianza (`/admin/reports/trust`, pestaña «Confianza»)
Señales para revisar a mano. No acusan a nadie: ordenan dónde mirar. Cada lista trae hasta 50 filas.
- **Datos de contacto en el chat:** quién escribió mensajes que se taparon, con cuántos y en cuántos pedidos. Puede ser un cliente, un comercio o un repartidor.
- **Clientes frecuentes que dejaron de pedir:** le compraron 3 veces o más a un comercio en los 60 días anteriores al período y en el período no le pidieron nada. Se marca si siguen pidiendo en otros comercios y cuántos mensajes tapados hubo entre los dos. Las dos cosas juntas son la señal más fuerte de que arreglaron por fuera.
- **Promos desde varias cuentas:** el mismo teléfono (comparando los últimos 10 dígitos) o la misma dirección (sin tildes ni mayúsculas, en la misma ciudad) usaron promos desde más de una cuenta en el período. Cuenta las promos del comercio y las de Pedilo.
- **Pagos:** contracargos del período y clientes con 3 o más pagos rechazados, que puede ser alguien probando tarjetas.

Los umbrales (3 pedidos, 60 días, 3 rechazos) quedan fijos en el código. Si hace falta moverlos seguido, pasan a la configuración del admin.

## Consecuencias
- Ya se puede ver qué demora un envío (el comercio, la espera del repartidor o el viaje) y qué repartidores sueltan pedidos.
- Las señales de confianza son el punto de partida para una IA futura: primero se revisan a mano y se ve cuáles aciertan.
- **Resuelto en ADR 0077:** el comercio ve el teléfono del cliente solo en un envío en curso que lleva su cadete. En retiros, con repartidor de Pedilo o con el pedido terminado, habla por el chat.
- **Resuelto en ADR 0077:** el chat sigue sin guardar el texto original; guarda qué tipo de dato se tapó (teléfono, mail, link o usuario), y el reporte de Confianza lo muestra por persona.
- **Resuelto en ADR 0077:** se entra con el celular y un código por WhatsApp o SMS, y la bienvenida y los cupones de un uso cuentan por número además de por cuenta.
- El cálculo es en memoria, como el resto de las métricas: alcanza para el volumen de una ciudad chica. Si crece, se pasa a vistas materializadas.
