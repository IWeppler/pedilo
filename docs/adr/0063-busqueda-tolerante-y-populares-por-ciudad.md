# 0063 — Búsqueda tolerante y «Lo más pedido» por ciudad

Estado: Aceptada

Fecha: 2026-12-07

## Contexto

La búsqueda literal deja sin resultados errores habituales de escritura. El inicio también necesita destacar productos según pedidos reales de la ciudad elegida, además de ofrecer platos para explorar.

## Decisión

La búsqueda compartida de `@pedilo/domain` ignora mayúsculas, tildes, puntuación y espacios repetidos. Admite prefijos, palabras en distinto orden y letras invertidas. Cada palabra de la consulta debe encontrar una coincidencia: desde cuatro caracteres admite un error; desde ocho, dos. Las palabras cortas y los números no reciben correcciones aproximadas. Los resultados exactos aparecen primero y los empates conservan el orden original.

Se aplica a nombres de comercios en el inicio y a nombres y descripciones de productos dentro de la carta. En la carta conserva las secciones y ordena las coincidencias dentro de cada una. En el inicio un orden elegido explícitamente, como precio o calificación, conserva prioridad sobre la relevancia.

El endpoint público `GET /v1/public/cities/:citySlug/popular-products` devuelve hasta seis productos, ordenados por cantidad de pedidos distintos completados en los últimos 14 días. La ventana usa la fecha del evento de entrega o retiro. Cada producto necesita al menos tres pedidos. Varias unidades, líneas repetidas o eventos duplicados del mismo pedido cuentan una sola vez. Los empates se resuelven por identificador de producto.

Solo cuentan sucursales de la ciudad solicitada, aunque un comercio opere en varias ciudades. Los productos deben pertenecer a comercios publicados en esa ciudad, estar activos y disponibles y tener una sección activa cuando corresponda. Si tienen variantes, necesitan al menos una disponible y muestran el precio mínimo disponible. No necesitan foto. Los comercios cerrados conservan el aviso de cierre de la tarjeta existente.

La sección «Lo más pedido» aparece al explorar el inicio sin búsqueda ni categoría seleccionada. Sus productos no se repiten en «Platos para probar». La consulta se guarda por ciudad con cinco minutos de vigencia y participa de la actualización manual. Si no hay suficientes pedidos, la sección no aparece. Una ciudad inexistente o inactiva devuelve 404.

## Consecuencias y validación

No se agregan dependencias ni migraciones. El cliente y la API deben publicarse con el contrato regenerado.

La búsqueda tiene pruebas de errores, transposiciones, acentos, consultas múltiples, prioridad de coincidencias y rechazo de números distintos. La integración del ranking prueba aislamiento por ciudad, pedidos distintos, ventana por fecha de finalización, productos ocultos o sin variantes disponibles, precios actuales, productos sin foto, límite y ciudades sin datos.
