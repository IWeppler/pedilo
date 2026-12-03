# 0056 — Pausa y demora del comercio

- **Estado:** Aceptada
- **Fecha:** 2026-12-03

## Contexto
Cuando hay mucho trabajo, el comercio no tenía cómo frenar la entrada de pedidos ni avisar que tardaba más. La única salida era rechazarlos o cargar un cierre del día (ADR 0018). Un cierre es para feriados y vacaciones, no para un rato de alboroto.

## Decisión
Un botón a la derecha del navbar del panel muestra tres estados: **Abierto**, **Con demora** y **Pausado**. Lo puede cambiar cualquier miembro del comercio, porque es operación del día, como aceptar pedidos. Solo funciona con el comercio aprobado. Queda en la auditoría.

**Con demora** (+15, +30 o +45 min):
- Se siguen recibiendo pedidos.
- El cliente ve el badge «Con demora».
- El tiempo estimado sube. La API ya entrega `prepMinutes` con la demora sumada, así que la app no tiene que calcularla.
- **Termina sola a la hora.** Volver a elegirla la renueva.

**Pausado:**
- No toma pedidos para ya: la API responde `409 MERCHANT_PAUSED`.
- En la app, el comercio va con los cerrados, como «Pausado por un rato» y sin «abre a las».
- Los pedidos programados siguen permitidos, porque son para más tarde y el comercio los acepta a mano.
- **La pausa es manual:** dura hasta que el comercio vuelva a «Abierto». Si se terminara sola, sería lo mismo que la demora.

**Datos:**
- En la tabla `merchants` (migración 0047): `paused_at`, `delay_minutes` y `delay_until`.
- Es un estado de todo el comercio, no de cada sucursal.

## Consecuencias
- Si el comercio se olvida de sacar la pausa, no recibe pedidos para ya hasta que lo note. El botón queda en rojo en todas las páginas del panel.
- La app del cliente necesita una versión nueva para mostrar «Con demora» y «Pausado por un rato». Sin ella, un comercio pausado se ve como cerrado y la demora igual sube el tiempo estimado.
