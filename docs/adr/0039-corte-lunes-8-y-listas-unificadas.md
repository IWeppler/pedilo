# 0039 — Corte de liquidación el lunes 08:00 y listas del admin sin pestañas

- **Estado:** Aceptada
- **Fecha:** 2026-11-30

## Contexto
La semana de liquidación cerraba el lunes 00:00 (ADR 0013). El cierre de madrugada no le sirve a nadie: el admin lo revisa a la mañana y el comercio recibe la liquidación de noche. Además, en el panel de superadmin, comercios, repartidores y reclamos se veían en pestañas por estado. Lo que necesita al admin quedaba en una pestaña y el resto no se veía junto.

## Decisión
- **Corte:** lunes 08:00 en `SETTLEMENT_TIMEZONE` (`SETTLEMENT_CUTOFF_MINUTE` en `@pedilo/domain`). Reemplaza el lunes 00:00 de ADR 0013.
- **Vencimiento:** sin cambios, corte + `SETTLEMENT_DUE_DAYS` (7): vence el lunes siguiente a las 08:00. El comercio tiene toda la semana para pagar.
- **Transición:** la primera semana después del cambio cubre del lunes 00:00 al lunes 08:00 siguiente. No se pierde nada: entra todo asiento no liquidado anterior al corte.
- **Listas del admin:** una sola lista por pantalla, sin pestañas, con el estado de cada fila a la vista.
  - Comercios: primero «En revisión» (el más antiguo arriba); el resto, lo más reciente primero.
  - Repartidores: primero «En revisión» (el más antiguo arriba); el resto, lo más reciente primero.
  - Reclamos: primero los escalados, después los abiertos y al final los resueltos o cerrados. Salud y seguridad arriba dentro de cada grupo.
- El orden lo da la API. El filtro `status` sigue disponible en los endpoints.

## Consecuencias
- Los reclamos siguen limitados a 200 filas: con muchos cerrados, los más viejos dejan de verse en la lista.
- Comercios y repartidores no tienen límite; con muchas filas habrá que paginar o buscar.
