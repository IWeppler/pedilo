# ADR 0084: Ganancias del repartidor y cuenta suspendida

Estado: aceptado
Fecha: 2026-12-15

## Contexto

La plata del repartidor estaba en «Perfil», entre ajustes y calificaciones. Decía «te pagaron» por lo
generado, y el total salía de los últimos 50 envíos. A un repartidor suspendido la app le tapaba todo: si
llevaba un envío perdía la dirección, y no tenía cómo escribirle a Voyya ni eliminar su cuenta.

## Decisión

- **Pestaña «Ganancias»:** lo generado esta semana, hoy, la semana pasada y este mes; la cuenta con cada
  comercio, con sus movimientos, y los últimos envíos. «Perfil» queda para los datos y la cuenta.
- **`GET /v1/courier/earnings`** suma todos los envíos, con los días de la ciudad del repartidor y la semana
  desde el lunes. Dice «generaste», nunca «cobraste»: paga cada comercio.
- **El efectivo por rendir no va en rojo:** es parte normal del trabajo, no un error.
- **Suspendido, sigue entrando.** No recibe ofertas, pero termina lo que lleva, ve sus cuentas y puede
  eliminar la cuenta. La API acepta su ubicación solo con un envío en curso.
- **En revisión o rechazado:** puede escribirnos y eliminar la cuenta desde esa pantalla.
- **Contacto:** `EXPO_PUBLIC_SUPPORT_EMAIL`. Sin él, el botón abre la política de privacidad, que tiene los
  datos de contacto.
- **Teclado en Android:** la app de clientes usa `padding` en todas las pantallas con campos, como la de
  repartidores (ADR 0083).

## Consecuencias

- Hay que publicar la API antes que la app: sin el endpoint, «Ganancias» muestra un error y deja reintentar.
- Los avisos de pago siguen mandando `/profile`, para las versiones anteriores; la app nueva abre «Ganancias».
- Un envío no entregado cuenta en la fecha de su última modificación.
