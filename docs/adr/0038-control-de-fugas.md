# 0038 — Control de fugas: tasa de cancelación, pregunta al cliente, patrones y advertencias

- **Estado:** Aceptada
- **Fecha:** 2026-11-28

## Contexto
Una «fuga» es un pedido que arranca en Pedilo y se termina cobrando por fuera para no pagar la comisión: el comercio lo cancela o lo rechaza en la app y lo entrega igual. Con una comisión del 3% (ADR 0033) el incentivo es chico, pero la hoja Decisiones del backlog pide que se vea. Este ADR cubre la épica 18 completa: tasa de cancelación por comercio (18.1), pregunta al cliente (18.2), patrones sospechosos (18.3) y consecuencias escalonadas (18.4).

## Opciones consideradas
- **Preguntar enseguida** vs **un rato después**. Una hora después: el pedido ya tuvo tiempo de llegar «por fuera», y la pregunta no se mezcla con el aviso de la cancelación.
- **Botones Sí/No en la notificación** vs **pregunta en la pantalla del pedido**. En la pantalla del pedido: la notificación lleva ahí, y el cliente puede contestar aunque no la haya tocado. Los botones en la notificación cambian según el sistema operativo y suman complejidad.
- **Tasa sola** vs **tasa con un mínimo de pedidos**. Con mínimo (10 pedidos): un comercio que cancela 1 de 3 no es una alarma. Además, 3 o más cancelaciones en una semana avisan sin importar la tasa.
- **Mostrarle la respuesta al comercio** vs **no**. No: evita represalias contra el cliente. Solo la ve Pedilo.
- **Consecuencias automáticas** vs **las aplica el admin**. Las aplica el admin: una tasa alta puede tener una explicación (un corte de luz, un feriado) y en un pueblo un castigo injusto pesa. El sistema marca a quién revisar; la persona decide.
- **La segunda consecuencia**: la planilla decía «pierde la aceptación automática y baja en el orden», pero la aceptación es manual (hoja Decisiones), así que queda solo bajar en la lista.

## Decisión
- **Cuenta** como cancelación del comercio un rechazo, o una cancelación hecha por el comercio (evento con actor MERCHANT). No cuentan las del cliente, las vencidas ni las de un pago con tarjeta que nunca se completó.
- **Pregunta** (`orders.leak_check_answer`, `leak_check_answered_at`): al cancelar o rechazar, se programa un push al cliente para una hora después («¿Te llegó tu pedido igual?»), por la bandeja de avisos con `next_attempt_at`. En la pantalla del pedido aparece «¿Te entregaron el pedido igual?» con «Sí, me lo entregaron» y «No». Se contesta una vez, dentro de los 7 días, con el token de seguimiento (`POST /public/orders/{id}/leak-check`). Responde 409 con LEAK_CHECK_NOT_APPLICABLE, LEAK_CHECK_ANSWERED o LEAK_CHECK_CLOSED.
- **Admin** (`GET /admin/cancellations`, sección «Cancelaciones»): por comercio, cuántos pedidos recibió y cuántos canceló en 30 días, la tasa, los de los últimos 7 días y las posibles fugas. «Revisar» si la tasa supera el 10% con 10 pedidos o más, si cancela 3 o más en una semana o si tiene alguna posible fuga. Abajo, la lista de posibles fugas con el pedido, el motivo del comercio y cuándo avisó el cliente.
- **Patrones** (18.3, en el mismo reporte): el mismo cliente (cuenta, o teléfono en pedidos viejos) con 2 o más pedidos cancelados por el mismo comercio en el período, y pedidos cancelados por el comercio que un repartidor igual retiró o entregó. Un comercio con algún patrón también queda en «Revisar».
- **Advertencias** (18.4, tabla `merchant_strikes`, `POST /admin/merchants/{id}/strikes`): las registra el admin desde la ficha del comercio, con un motivo que ve el comercio. Duran 90 días. El nivel es la cantidad vigente: 1, aviso arriba en todas las páginas del panel; 2, el comercio baja en la lista de la app (después de los abiertos que no tienen advertencias); 3, el local se pausa (queda suspendido y el admin lo reactiva).
- **Plazo para cancelar** (18.4): pasados 5 minutos de aceptado, el comercio ya no puede cancelar (409 CANCEL_WINDOW_CLOSED) y el panel deja de ofrecerlo. Lo cancela Pedilo desde la ficha del comercio con el código del pedido (`POST /admin/orders/cancel`). Cuenta como cancelación del comercio: entra en la tasa y se le pregunta al cliente.

## Consecuencias
- Un «Sí» no prueba nada por sí solo: es una señal para que Pedilo llame al comercio y al cliente.
- El push llega solo a los celulares registrados para ese pedido. Sin push, la pregunta igual queda en la pantalla del pedido.
- La cancelación que hace Pedilo queda registrada con actor «comercio» y el motivo «Cancelado por Pedilo a pedido del comercio», para que cuente en la tasa. Quién la hizo queda en `actor_user_id`.
- Pendiente: avisar al comercio por push o email cuando recibe una advertencia.
