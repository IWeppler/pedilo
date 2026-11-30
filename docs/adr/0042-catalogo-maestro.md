# 0042 — Catálogo maestro: buscar al cargar un producto y foto sugerida

- **Estado:** Aceptada
- **Fecha:** 2026-11-30

## Contexto
Un kiosco o almacén tiene cientos de productos que existen igual en todos lados: la misma Coca-Cola de 1,75 L con el mismo código. Cargarlos a mano (nombre, código, foto) es lo que más frena el alta (ver ADR 0041). Hay un catálogo de unas 98 mil fichas de supermercado (almacén, bebidas, kiosco, limpieza, librería, perfumería…) en un proyecto de Supabase aparte, en el esquema `catalogo_maestro`, que se lee solo por funciones (RPC) con una clave publishable: `resumen`, `por_codigo`, `por_codigos`, `buscar` y `listar`.

Las fotos de las fichas son links a los servidores de las cadenas (Jumbo/Disco/Vea, Carrefour, Coto, Día). Pueden moverse o borrarse, y su uso no está aclarado. La categoría unificada (unas 15 de primer nivel) todavía se está armando del lado del catálogo.

## Decisión
- **Consulta en vivo, sin copia.** La API consulta el catálogo cuando el comercio busca (`GET /merchants/{id}/master-catalog/search?q=`): con 8 a 14 dígitos busca el código exacto (`por_codigo`); si no, por texto (`buscar`, hasta 20). Lo puede usar cualquier miembro del comercio. El panel nunca habla con el catálogo directo.
- **Ficha normalizada:** `barcode` (EAN-13 o EAN-8, el del envase, a partir del GTIN-14), nombre, marca, presentación armada («1,75 L», «6 × 500 g»), categoría `{ code, name }` cuando venga y la foto sugerida (solo https).
- **Alta rápida:** el formulario de producto nuevo tiene «Buscar en el catálogo de Pedilo». Se puede tipear el nombre o escanear el código (el lector manda dígitos y Enter). Si el código aparece una sola vez, se completa solo. Elegir una ficha completa el nombre y el código. Si el comercio ya tiene un producto con ese código, en lugar de «Usar» se ofrece abrirlo. Si se escanea un código que no está, queda puesto como código del producto para cargarlo a mano. Precio, sección y el resto los pone el comercio.
- **Foto: sugerencia que se copia al aceptarla.** El panel muestra la foto de la cadena solo como vista previa. Si el comercio la deja tildada («Usar la foto del catálogo») y no eligió una propia, al crear el producto el panel llama a `PUT …/products/{productId}/image/from-catalog` con el código. La API busca la ficha por ese código (no acepta URLs del cliente), baja la foto (https, hasta 8 MB, 10 s) y la guarda como una foto subida por el comercio (ADR 0017: WebP, sin metadatos, en el almacenamiento propio). El menú publicado nunca enlaza a la cadena. Si falla, el producto ya existe y se abre para reintentar la foto, igual que con una foto propia (ADR 0041).
- **Errores:** sin catálogo configurado, o si el catálogo o la foto no responden, se responde 503 (`UNAVAILABLE`). Si la ficha no tiene foto, 400 (`NO_IMAGE`). Si el código no existe, 404.
- **Configuración:** `CATALOGO_MAESTRO_SUPABASE_URL` y `CATALOGO_MAESTRO_SUPABASE_PUBLISHABLE_KEY` en la API. Sin las dos, la búsqueda queda apagada y el resto funciona igual.

## Consecuencias
- Cargar un producto conocido es buscarlo o escanearlo, poner el precio y guardar.
- Una foto que la cadena borre después no afecta a Pedilo: ya es una copia propia. Solo se copian las fotos de productos que se cargan de verdad, no las 98 mil.
- Los derechos de las fotos de las cadenas siguen sin resolver. Si hay que dejar de usarlas, alcanza con que el catálogo deje `imagen_url` vacío: la búsqueda y el alta siguen igual.
- La categoría del catálogo se muestra en los resultados, pero todavía no se traduce a la sección del comercio ni al «Tipo de producto» (ADR 0027). Se hará cuando el catálogo tenga las categorías unificadas con código fijo.
- Pendiente: usar el catálogo en la importación de planillas (completar nombre y foto por código con `por_codigos`) y ofrecer la foto del catálogo al editar un producto existente que tiene código y no tiene foto.
