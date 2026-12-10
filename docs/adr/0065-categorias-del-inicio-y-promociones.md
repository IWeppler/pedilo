# 0065 — Categorías del inicio administrables y promociones con imagen amplia

- **Estado:** Aceptada
- **Fecha:** 2026-12-07

## Contexto

El inicio mezclaba tipos de comida destacados con todos los rubros excepto Gastronomía. El admin podía elegir y ordenar los tipos de comida, pero no controlar la visibilidad de los rubros en esa fila ni intercalarlos. Las promociones mostraban una imagen de apenas 56 × 56 puntos.

## Decisión

`featuredOrder` pasa a definir la posición de cualquier categoría, de producto o comercio, en una sola fila del inicio. Un valor vacío oculta la categoría de esa fila sin desactivarla ni quitarla del catálogo. Se conservan las reglas de visibilidad por categoría y ancestros activos.

Admin → Categorías → Inicio de clientes muestra la fila completa y enlaces para editar nombres, posiciones y estado. Los formularios de ambos tipos permiten configurar la posición. «Todo» permanece como opción fija al principio para quitar el filtro; no representa una categoría del catálogo.

La app consulta `GET /v1/categories?featured=true` sin separar tipos. La API ordena por posición, nombre e identificador. Al actualizar la lista, una selección que ya no aparece deja de filtrar comercios. La consulta tiene un minuto de vigencia y se actualiza también con el gesto de refrescar el inicio.

La migración `0054_categorias_del_inicio.sql` amplía la restricción de `featuredOrder` y asigna a los rubros existentes una posición después de los tipos de comida, respetando el orden anterior. Gastronomía queda oculta inicialmente; el admin puede destacarla. El seed asigna valores iniciales sin reponer categorías que el admin decidió ocultar.

Las promociones muestran la imagen existente del comercio como fondo sobre el 62% derecho de la tarjeta, a todo el alto, con un fundido hacia el rojo de Pedilo. La tarjeta se adapta al ancho disponible y el contenido puede crecer con el tamaño de letra. Sin imagen, el texto usa todo el ancho. Se conservan los destinos, la atribución y el registro de impresiones y clics.

## Consecuencias y validación

Aplicar 0054 antes de publicar la API, el admin y la app de clientes. No se agregan dependencias móviles.

Las pruebas verifican orden entre rubros y productos, edición, ocultamiento sin desactivar, ancestros inactivos, permisos y preservación de posiciones al migrar. La exportación web permite revisar las tarjetas en anchos de 320, 390 y 1024 píxeles con datos de prueba sin enviar eventos reales.
