# ADR 0088: Plan de inversión en el informe privado

Estado: aceptado
Fecha: 2026-12-16

## Contexto

Quien financia el lanzamiento necesita ver cuánta plata hace falta, cuándo, para qué y si se cumple lo prometido.
El informe privado (ADR 0087) mostraba interés y pedidos, pero no el plan. Además, el repositorio es público.

## Opciones consideradas

- **Escribir el plan en la web:** cualquiera podría leerlo en el código o en los archivos de la página. Se descartó.
- **Un documento aparte:** se desactualiza y no se compara con los pedidos reales. Se descartó.

## Decisión

- El plan se carga en Admin → Interesados → Plan de inversión y vive en la base (`launch_plan`, una sola fila). En el
  código quedan la forma y las cuentas, nunca los montos.
- Cada link elige si lo incluye (`includes_plan`). Los demás no reciben ningún dato del plan.
- Cada etapa tiene presupuesto, fechas y metas con un nivel de alerta. Desde que empieza, el informe muestra el valor
  real de cada meta, lo gastado y lo que entró.
- Cómo se mide:
  - **Pedidos por día:** completados, promedio de los últimos 14 días de la etapa.
  - **Recompra:** compradores nuevos que volvieron en 14 días sin una promo de Voyya. Solo cuentan los que ya
    cumplieron ese plazo.
  - **Costo por comprador:** publicidad, folletería y cupones desde el principio, sobre los compradores nuevos.
  - **Comercios y repartidores sumados:** los que están en la etapa «Sumado» de los formularios.
- Los gastos se anotan a mano. Las promociones salen de los pedidos.
- Lo que paga quien lleva Voyya se ve aparte (`ownCategories` en el plan, `paid_by` en cada gasto): no suma a lo que se
  pide, pero sí a cuánto cuesta todo. Los meses para recuperar se calculan de las dos formas.
- Los montos se guardan en pesos. El informe y el panel los muestran también en dólares, con el valor cargado en el plan.
- Los pedidos anteriores a la primera etapa con meta de pedidos no cuentan: son pruebas.

## Consecuencias

- Migraciones `0073_plan_de_inversion` y `0074_quien_paga_los_gastos`.
- No se puede decir qué compradores trajo cada red: el pedido solo guarda si vino de un aviso o de una oferta. Un
  cupón distinto por canal da una aproximación.
