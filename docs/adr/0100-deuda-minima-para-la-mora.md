# ADR 0100: La mora empieza con $10.000 pendientes

Estado: aceptado
Fecha: 2026-12-18

## Contexto

La mora (ADR 0068) contaba desde lo más viejo sin pagar, por chico que fuera. Un comercio con una liquidación de $921
veía "Tenés un pago pendiente", la advertencia del día 5 y, el día 10, quedaba pausado.

## Decisión

- **Con menos de $10.000 pendientes no hay mora:** ni aviso, ni advertencia, ni pausa (`BILLING_MIN_DEBT_MINOR`).
- **La mora cuenta desde el día en que lo pendiente llegó a $10.000** (`billingDebtStart`): se suma de lo más viejo a
  lo más nuevo y se toma la fecha de la deuda que pasa el mínimo. No desde lo más viejo: si no, una deuda chica de hace
  semanas pausaría al comercio sin aviso apenas se le sume otra.
- Vale para todo lo que usa la mora: el aviso del panel, la pausa automática y el estado en el admin.

## Consecuencias

- La deuda chica se sigue mostrando en Pagos y se puede pagar; solo no avisa ni pausa.
- Una cuota mensual completa ($25.000) pasa el mínimo sola: para las cuotas no cambia nada.
