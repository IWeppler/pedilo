# 0079 — Panel ágil y cortes de conexión

- **Estado:** Aceptada
- **Fecha:** 2026-12-15

## Contexto
Una auditoría del panel del comercio, usado con un pico de pedidos simulado, encontró:
- Sin internet la pantalla no avisaba. Tocar «Aceptar» reemplazaba el tablero por un error que no se iba solo.
- El sonido viene apagado y nada lo decía en Pedidos. Con la sesión vencida, el pulso dejaba de consultar en silencio.
- Las funciones del panel corrían en Virginia (el valor por defecto de Vercel), con la API y la base en São Paulo.
- Los botones esperaban al servidor, y cada cambio de estado recargaba el tablero dos veces: por la respuesta y por el aviso en vivo de ese mismo cambio.

## Opciones consideradas
- **`experimental.useOffline` de Next:** deja pendientes las navegaciones y Server Actions cortadas, y las repite al volver. Si se perdió solo la respuesta, repite una acción que ya se hizo. En un pago a un repartidor la duplicaría. Descartada.
- **Tablero completo en el cliente:** permite adelantar todo, pero manda más código al navegador y duplica lo que ya dibuja el servidor.
- **Tarjetas del servidor, ubicadas por el cliente:** elegida.

## Decisión
- **Región:** `apps/merchant-web/vercel.json` fija `gru1`.
- **Cambios al instante:** la acción principal de un pedido mueve la tarjeta enseguida (`OrderMovesProvider`, `useOptimistic`); lo mismo pausar un producto o cambiarle el precio. Si falla, vuelve a su lugar con el motivo. Rechazar y cancelar no se adelantan. El estado final sale de `orderStatusAfterAction` (domain).
- **Un solo refresco:** las acciones del tablero devuelven la versión del pulso, leída antes de dibujar. `createRefreshGate` ignora el aviso de ese cambio y recarga solo si cambió otra cosa.
- **Conexión:** dos consultas fallidas, o el navegador sin red, muestran «Sin conexión» en todas las páginas. Con la sesión vencida se ofrece volver a ingresar, y se sigue probando.
- **Nada se repite solo, salvo leer:** una acción cortada muestra un mensaje que pide fijarse si quedó. Las lecturas del panel a la API se reintentan una vez.
- **Error de una sección:** quedan el menú y los avisos, y se reintenta cada 10 s.
- **Alarma:** Pedidos ofrece activarla hasta que el comercio elija, y avisa si el navegador todavía no la deja sonar.

## Consecuencias
- Las acciones nuevas del tablero usan `useBoardAction` o `useRunAction`, y devuelven `boardSaved(merchantId)`.
- Si la API cambia los pasos que encadena al aceptar o marcar listo, hay que cambiar `orderStatusAfterAction`.
- En el plan Pro de Vercel, `gru1` cuesta más que `iad1`.
- Una pestaña sin conexión no recibe pedidos: el aviso lo dice, no lo resuelve.
