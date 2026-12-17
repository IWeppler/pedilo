# ADR 0091: Una sola lista de comercios

Estado: aceptado
Fecha: 2026-12-17

## Contexto

Saber cómo está un comercio pedía abrir Comercios, Liquidaciones, Suscripciones y Contactos. Lo que debe estaba repartido
entre dos de esas pantallas.

## Decisión

- **`/merchants` junta todo:** una fila por comercio con su situación, la cuota del mes y lo que debe (cuotas y
  liquidaciones sumadas). Arriba los que esperan revisión, después los que deben. Buscador y filtro por estado.
- **Los interesados de la web están en la misma lista.** Si se registran con el mismo celular, queda solo la fila del
  comercio, y lo que contestaron pasa a su ficha.
- **La situación dice si aparece en la app** (ADR 0068, ADR 0071), no solo si está aprobado.
- **La ficha tiene tres partes:** Cuenta (deuda, pagos, cuota, liquidaciones y ajustes), Local y Acciones.
- **`GET /admin/merchant-directory`** arma la lista. `GET /admin/merchants/:id/subscription` trae todas las cuotas de un
  comercio. Reemplazan a `GET /admin/subscriptions` y `GET /admin/settlements`.
- **Los clientes anotados** van a la lista de clientes (`/customers`, ADR 0092).
- **Los repartidores interesados no tienen lista,** por decisión del dueño del proyecto. Siguen contando en Resultados.

## Consecuencias

- La lista se trae entera y se filtra en el servidor del admin. Alcanza para una ciudad; con miles de comercios hay que
  paginarla.
- Un comercio que se registra con otro celular queda dos veces: como comercio y como interesado.
- Si un repartidor interesado pide que se borren sus datos, hay que hacerlo con `DELETE /admin/interest/:id`.
