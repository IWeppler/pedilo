# ADR 0092: Contactos mide cuántos hay y cuántos usan Voyya

Estado: aceptado
Fecha: 2026-12-17

## Contexto

El panel decía cuántos comercios y repartidores hay, pero no cuántos usan Voyya. De los clientes con cuenta no había lista.

## Decisión

- **El menú tiene una sección Contactos** con Comercios, Repartidores y Clientes. Las tres pantallas son iguales:
  indicadores arriba, buscador, filtros y una tabla.
- **Usar Voyya es haber hecho algo en los últimos 30 días:** el comercio completó un pedido, el repartidor entregó y el
  cliente hizo un pedido que se completó.
- **Los clientes se agrupan solos por cantidad de pedidos completados:** sin pedidos, 1, 2 a 4, y 5 o más. No hay
  categorías cargadas a mano, que quedarían viejas con cada pedido.
- **Quien se anotó en la web y después se registró** con el mismo celular o email aparece una sola vez, con su cuenta.
- **`GET /admin/customer-directory`** arma la lista de clientes. `GET /admin/couriers` suma las entregas de cada uno y
  `GET /admin/merchant-directory`, los pedidos de 30 días y lo que falta liquidar.
- **«Sin liquidar» no es deuda:** son cargos que todavía no entraron en una liquidación. Por eso va separado de la deuda
  total, junto al botón que cierra la semana.

## Consecuencias

- Las promos todavía no se pueden dirigir a un grupo de clientes. Si hace falta, se usan estos mismos grupos.
- La lista de clientes se calcula en memoria y se muestra de a 50. Con decenas de miles de clientes hay que pasarla a SQL.
