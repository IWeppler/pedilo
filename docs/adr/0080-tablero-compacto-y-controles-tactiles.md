# ADR 0080: Tablero compacto, controles táctiles y menos consultas

Estado: aceptado
Fecha: 2026-12-15

## Contexto

La auditoría del panel (ver ADR 0079) encontró que:

- hasta 1440 px el tablero tenía dos columnas, y «Listos» y «En camino» quedaban muy abajo;
- en el celular el aviso de pedidos nuevos ocupaba unos 160 px o más y alejaba «Aceptar»;
- en el celular la tabla del catálogo se cortaba, con editar y eliminar fuera de la pantalla;
- el 63 % de los textos de Pedidos medía 12 px o menos, y casi todos los botones menos de 40 px;
- cada «Aceptar» volvía a pedir la cuenta y la deuda, que casi nunca cambian.

## Decisión

- **Tablero:** cuatro columnas desde 56rem de ancho disponible (una notebook, o una tablet con el
  menú colapsado). La tarjeta junta chat, impresión y «⋯» en un renglón. No se quitó ninguna acción.
- **Aviso:** un renglón compacto con la cantidad y el vencimiento. «Ver pedidos» no aparece cuando ya
  se está en el tablero; los códigos, solo si son hasta tres y hay lugar.
- **Catálogo en el celular:** la misma tabla se dibuja como lista, con todas las acciones a la vista.
- **Tamaños:** `text-xs` pasa a 13 px en todo el panel. Botones y campos miden 36 px con mouse y 44 px
  en pantallas táctiles (`pointer-coarse`), definidos en `components/ui`.
- **Consultas:** `createMemory` (`@pedilo/web-utils`) recuerda 60 s la cuenta y la deuda en cada
  instancia del servidor, por sesión (hash del token) y comercio. Los errores no se guardan, y la
  deuda solo si está al día: al pagar, el aviso se va enseguida. Cada «Aceptar» pasa de 7 a 5 consultas.

## Consecuencias

- Un aviso de deuda nueva, o un cambio en la cuenta, puede tardar hasta un minuto en verse.
- Los permisos no dependen de esta memoria: los sigue controlando la API en cada llamada.
