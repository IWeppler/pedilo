# ADR 0099: Un solo botón de avisos en el panel del comercio

Estado: aceptado
Fecha: 2026-12-18

## Contexto

El comercio tenía tres lugares para lo mismo: un banner grande en Pedidos ("La alarma está apagada en este dispositivo"),
un interruptor de sonido y un botón "Activar notificaciones" dentro de la campana, que quedaba ahí siempre. El admin lo
resuelve con un solo botón en el navbar.

## Decisión

- **Un botón de parlante en el navbar** prende y apaga los avisos de este dispositivo: la alarma y las notificaciones
  van juntas. Prenderlo pide el permiso de notificaciones en ese mismo toque, que es también el que el navegador exige
  para dejar sonar la alarma. Apagarlo quita la suscripción del dispositivo.
- **La campana muestra solo los avisos:** los pedidos sin ver, "Ver pedidos" y "Marcar como vistos".
- **La primera vez, en Pedidos, un modal pregunta** "¿Te avisamos cuando entra un pedido?". Cerrarlo cuenta como
  "Ahora no" y no vuelve a aparecer en ese dispositivo.
- **En «Mi comercio»** queda el mismo interruptor y, con las notificaciones activas, qué temas recibir (ADR 0070) y la
  prueba. Si las notificaciones no se pudieron activar, bloqueadas o no soportadas, lo dice ahí.
- Si el navegador todavía no deja sonar, o bloquea las notificaciones, el parlante lleva un punto ámbar.
- Un dispositivo que ya tenía notificaciones y nunca eligió el sonido queda con los avisos prendidos.

## Consecuencias

- Con los avisos apagados no aparecen ni la alarma ni las notificaciones del sistema, tampoco con la pestaña abierta.
- La preferencia se guarda con la clave de antes (`pedilo.alerts.sound`): nadie pierde lo que eligió.
