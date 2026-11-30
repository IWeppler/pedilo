# 0041 — Carga rápida del catálogo: código de barras, formulario rápido e importación de planillas

- **Estado:** Aceptada
- **Fecha:** 2026-11-30

## Contexto
Cargar un catálogo producto por producto sirve para una rotisería de 15 platos. Para un kiosco, almacén o vinoteca de cientos o miles de productos es una barrera. Muchos de esos comercios ya tienen sus productos en un Excel o en el sistema de caja. Este ADR cubre lo que no depende del catálogo maestro de Pedilo (pendiente): el código de barras, el alta rápida y la importación.

## Decisión
- **Código de barras** (`products.barcode`, opcional): un EAN/UPC o un código interno del comercio, de 3 a 32 letras, números o guiones. Solo lo ve el comercio; no se publica. No es único: el mismo código puede quedar en un producto eliminado y en uno activo. En `PUT` del producto, si el campo no viene se conserva y `null` lo borra.
- **Formulario rápido:** al crear se puede elegir la foto en el mismo formulario. Se sube apenas se crea el producto; si falla, se abre el producto para reintentar. Variantes y extras quedan plegados mientras no haya ninguno. «Crear y cargar otro» vuelve al formulario vacío con la misma sección y un aviso de lo creado.
- **Importar planilla** (`POST /merchants/{id}/menu/import`, hasta 2000 filas):
  - El navegador lee el archivo: CSV con `,`, `;` o tabulación, o `.xlsx` con `read-excel-file`. Adivina qué columna es cada dato por los títulos (nombre, precio de venta, código, sección, descripción) y el comercio lo corrige. «Precio de costo» no se toma como precio. Si no hay columna de nombre, «Descripción» se usa como nombre (sistemas de caja). El stock y las demás columnas se ignoran.
  - Cada fila se reconoce primero por código y si no por nombre, sin tildes ni mayúsculas. Si el código es nuevo, también se busca por nombre entre los productos cargados sin código, para no duplicar lo que se cargó a mano.
  - Si existe, se actualiza: precio, nombre, y código, sección y descripción si vienen. Si estaba eliminado, vuelve a la venta. Si no existe, se crea. Las secciones que faltan se crean.
  - Errores por fila: sin nombre, precio ilegible, código inválido, fila repetida, varios productos activos con el mismo nombre o código, o producto con variantes (su precio está en cada variante). Esas filas se saltean y el resto se importa.
  - `dryRun: true` devuelve el plan fila por fila (nuevo, se actualiza, sin cambios, con error). La pantalla lo muestra antes de confirmar.
  - Se audita como un solo evento (`menu.import`) con el resumen.

## Consecuencias
- Actualizar precios de todo un comercio es reimportar su planilla.
- Con el código cargado, el escaneo y el catálogo maestro (próximo paso) pueden reconocer los productos del comercio.
- No hay stock: la columna se ignora. Si se agrega stock, la importación es el lugar natural para cargarlo.
- La planilla viaja como JSON a la API (hasta 2000 filas por vez); para más, se divide.
