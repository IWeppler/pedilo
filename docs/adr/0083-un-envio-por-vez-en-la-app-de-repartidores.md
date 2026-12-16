# ADR 0083: Un envío por vez en la app de repartidores

Estado: aceptado
Fecha: 2026-12-15

## Contexto

En «En curso» cada envío era una tarjeta con todo: tres envíos medían más de dos pantallas, el botón principal
quedaba al final de cada tarjeta y la dirección se leía en 14 px. La app abría en «Ofertas» aunque hubiera un
envío en curso, descartar una oferta no tenía vuelta atrás y el círculo de actualizar aparecía solo.

## Decisión

- **Un envío por vez, con lo del paso actual.** Para retirar, el nombre del comercio; para entregar, la
  dirección. El resto del envío está en «Ver todo el envío»: no se quitó ninguna función.
- **Botones fijos abajo**, al alcance del pulgar: el principal de 56 px y los demás de 48 px.
- **Los demás envíos, en una lista «Después».** Tocar uno lo pasa al frente: el orden lo decide el repartidor.
- **Orden sugerido** (`orderDeliveries`, en `packages/domain`): lo que ya empezó, lo retirado, lo listo y lo
  que se prepara. Al retirar uno, sigue otro que ya esté listo en el mismo comercio.
- **Los datos nuevos nunca cambian el envío de la pantalla**, salvo que ese envío ya no esté. Después de cada
  cambio los botones esperan 1,5 segundos.
- **La app abre en «En curso»** si hay envíos, salvo que se haya abierto desde un aviso.
- **«No me interesa» se puede deshacer** durante 5 segundos. La API se entera después, o al salir de la app.
- **El círculo de actualizar aparece solo al deslizar.** Al volver a la app se piden los datos en el momento.
- **Teclado:** en Android la ventana ya no se achica. Las pantallas con campos usan
  `KeyboardAvoidingView` con `padding` y las pestañas se esconden al escribir.

## Consecuencias

- Para ver un dato de otro envío hay que tocarlo.
- Si la app se cierra de golpe en esos 5 segundos, la oferta descartada vuelve a aparecer.
- El orden no tiene en cuenta distancias.
- El teclado y el gesto de deslizar hay que probarlos en un teléfono: en la web no se ven.
