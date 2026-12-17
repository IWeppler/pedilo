# ADR 0094: Consultas de la API medidas a escala

Estado: aceptado
Fecha: 2026-12-17

## Contexto

Medimos la API con 60 comercios, 3.600 productos y 100.000 pedidos. El inicio de la app hacía más de 300 consultas por
endpoint (unas cinco por comercio, en fila), cada pedido nuevo recorría toda la tabla de pedidos para controlar el
teléfono, y los reportes filtraban fechas de una forma que no puede usar índices.

## Decisión

- **Una consulta por tabla, no por fila.** Los listados cargan sus datos con `inArray` y los agrupan con `groupBy`
  (`lib/group-by.ts`).
- **Promedios, medianas y conteos se calculan en la base.** No se traen todas las filas para resumirlas en memoria.
- **Las fechas locales se filtran con `localDayBetween`** (`reports/range.ts`), que compara la columna sin transformarla.
- **Los estados en curso se listan** (`ACTIVE_ORDER_STATUSES`) en vez de excluir los finales, para usar el índice.
- **Los pedidos simultáneos de la misma lista comparten el cálculo** (`lib/share-in-flight.ts`). No es una caché: cuando
  termina, el siguiente vuelve a consultar, así que nadie ve un comercio abierto que ya cerró.
- **Índices nuevos** en la migración `0077`. El del teléfono usa la misma expresión que `samePhone`: se cambian juntos.

## Consecuencias

- El reporte de clientes ya no lee todo el historial (ADR 0095).
- Cada índice hace un poco más lenta la escritura; con el volumen de una ciudad no se nota.
- La migración bloquea las escrituras de esas tablas mientras crea los índices. Con pocos pedidos es un instante; con
  tablas grandes habría que crearlos con `CONCURRENTLY`.
