# 0040 — Catálogo del comercio en tabla: acciones masivas, precio rápido y duplicar

- **Estado:** Aceptada
- **Fecha:** 2026-11-30

## Contexto
El catálogo del panel del comercio se veía como una tarjeta por sección con filas sueltas. Con 15 platos alcanza. Con un kiosco, almacén o vinoteca de cientos de productos no: no se puede buscar ni filtrar, y pausar o cambiar precios es de a uno, entrando a cada producto.

## Decisión
- **Una tabla** con columnas: elegir, imagen, nombre, categorías (sección + tipo de producto), precio de venta, a la venta (interruptor), editar, duplicar y eliminar.
- **Filtros en el cliente:** búsqueda sin tildes, sección y estado (Todos, A la venta, Pausados, Eliminados). Con «Todas las secciones» las filas se agrupan por sección, en el orden del menú.
- **Acciones masivas** con `POST /merchants/{id}/menu/products/bulk`: pausar, reanudar, eliminar, restaurar y mover de sección. Es todo o nada: si un id no es del comercio, responde 404 y no cambia nada. Se audita como un solo evento (`menu.product.bulk_*`). La selección solo cuenta las filas visibles.
- **«Eliminar» = archivar** (`active = false`): los productos no se borran (ADR 0006). Se restauran desde «Eliminados».
- **Precio rápido:** `PATCH …/products/{id}/price`, solo para productos sin variantes; con variantes, 400. Se edita en la fila: se guarda al salir del campo o con Enter.
- **Duplicar:** `POST …/products/{id}/duplicate` copia datos, variantes y opciones con ids nuevos y nombre «… (copia)». Después abre la copia para editarla. La foto no se copia: cada producto tiene su archivo (ADR 0017) y compartirlo haría que reemplazar una borre la otra.
- Las secciones se administran en una tarjeta aparte, debajo de la tabla.

## Consecuencias
- El menú se sigue trayendo entero y se filtra en el navegador. Para miles de productos habrá que paginar y buscar en la API.
- Primer paso de la carga más rápida del catálogo. Faltan el catálogo maestro, el escaneo de códigos, los sugeridos por rubro y la importación de planillas.
