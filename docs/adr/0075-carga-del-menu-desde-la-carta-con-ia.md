# 0075 — Carga del menú desde una foto de la carta, con IA

- **Estado:** Aceptada. El código está (2026-12-15); se activa cuando pase la prueba con 20 cartas reales.
- **Fecha:** 2026-12-14

## Contexto
Para un comercio de comida, el alta todavía es cargar plato por plato (ADR 0041). La planilla sirve para quien tiene un sistema de caja, pero una rotisería o una pizzería casi nunca tiene un Excel: tiene una carta impresa, una foto en Instagram o un PDF. El catálogo maestro (ADR 0042) cubre productos envasados con código, no platos.

Un modelo con visión puede leer la carta y devolver los productos con nombre, precio, sección y descripción. El criterio para elegirlo es **el costo primero**: tiene que salir lo bastante barato para ofrecérselo a todos los comercios sin cobrarlo aparte.

## Decisión

### Flujo
- En el menú del panel del comercio se agrega **«Cargar desde la carta»**, junto a «Importar planilla».
- El comercio sube **hasta 6 imágenes** (JPEG, PNG o WebP) o **un PDF de hasta 6 páginas**. El navegador convierte cada página del PDF en imagen (pdf.js) y achica todo a un máximo de 2000 px de lado largo. Así se controla el costo, porque el modelo cobra por cada bloque de 28 × 28 px, y la subida pesa menos.
- La API manda las imágenes al modelo y recibe una lista de filas con el **mismo formato que la importación de planillas** (ADR 0041): nombre, precio, sección y descripción. Cada fila puede traer una marca de «revisar» con el motivo («precio ilegible», «parece tener tamaños: chica / grande»).
- Esas filas pasan por el **mismo `dryRun`** de la importación. El comercio ve el plan fila por fila (nuevo, se actualiza, con error), corrige lo que haga falta y confirma. **Nada se publica sin esa confirmación.**
- Las variantes y los extras **no se crean en esta versión**: la importación todavía no los soporta. Si la carta muestra tamaños o gustos, la fila queda marcada para revisar y el comercio los carga a mano.
- Las fotos **no se guardan**: se usan para el pedido al modelo y se descartan. Las imágenes de los productos siguen el camino de siempre (ADR 0017).

### Catálogo maestro (completa lo pendiente del ADR 0042)
- En los rubros de súper, almacén y kiosco, a cada fila sin código se le busca una ficha con la búsqueda por texto que ya existe (`buscar`). Si aparece una sola ficha clara, se propone su nombre, su código y su foto, con la misma casilla «Usar la foto del catálogo». **No se suma IA ni embeddings para este paso:** primero hay que medir cuántas fichas acierta la búsqueda actual.

### Modelo
Se comparan los modelos más baratos con visión de Anthropic, OpenAI y Google (precios oficiales al 2026-12-14, en US$ por millón de tokens, tarifa estándar). Una carta de 4 fotos de unos 2000 × 1500 px, con unos 80 productos, da cerca de 8 mil tokens de salida en todos los modelos. La entrada cambia según cómo cada proveedor cuenta las imágenes:

| Modelo | Entrada / salida | Tokens por foto | Por carta | Cada 1000 cartas |
| --- | --- | --- | --- | --- |
| Gemini 2.5 Flash-Lite (`gemini-2.5-flash-lite`) | 0,10 / 0,40 | ~1.000 | ≈ US$ 0,004 | ≈ US$ 4 |
| GPT-6 Luna (`gpt-6-luna`) | 0,10 / 0,50 | ~3.000–3.600 | ≈ US$ 0,006 | ≈ US$ 6 |
| **Claude Haiku 5.5** (`claude-haiku-5-5`) | 0,10 / 0,50 | ~3.900 | ≈ US$ 0,006 | ≈ US$ 6 |
| Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`) | 0,25 / 1,50 | ~1.000 | ≈ US$ 0,014 | ≈ US$ 14 |
| Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) | 0,30 / 2,50 | ~1.000 | ≈ US$ 0,022 | ≈ US$ 22 |
| Claude Sonnet 5.5 | 2 / 10 | ~3.900 | ≈ US$ 0,12 | ≈ US$ 120 |
| Gemini 3.8 Flash (desde el 1/1/2027) | 1,50 / 7,50 | ~1.000 | ≈ US$ 0,07 | ≈ US$ 70 |

Notas:
- Los tres primeros están en el mismo orden de costo. Con 1000 cartas por mes, la diferencia entre ellos es de unos US$ 2. **La elección la decide la calidad de lectura en la prueba**, no el precio.
- Gemini cuenta menos tokens por imagen (bloques de 768 px a 258 tokens cada uno), pero 2.5 Flash-Lite es un modelo de 2025: es probable que lea peor las cartas difíciles y que lo retiren antes que los otros.
- Para GPT-6 Luna, la página de visión de OpenAI no publica el multiplicador de tokens por imagen. Se estimó con el de la familia 5.6 (1,2).
- Los tres aceptan imágenes y devuelven JSON con esquema (salida estructurada).
- El plan gratuito de Gemini no se usa: Google usa esos datos para mejorar sus productos y tiene límites de uso. Con el plan pago, no los usa.

**Decisión:** se usa **GPT-6 Luna** (`gpt-6-luna`) de OpenAI, con razonamiento `low` y salida estructurada (JSON con esquema). Empata en precio con Claude Haiku 5.5, y Pedilo ya usa OpenAI en otro proyecto (una sola cuenta, una sola factura y una experiencia conocida). El acceso al modelo queda detrás de una interfaz chica (`readMenuFromImages(images) → rows`), así que cambiar de proveedor después es cambiar una implementación, no el flujo.

- **Reintento con más detalle, solo si hace falta:** si el resultado sale mal (una carta con mucho diseño o una foto torcida), el comercio puede tocar «Leer con más detalle», que repite la lectura con un modelo de nivel medio de OpenAI (`gpt-6-sol`, US$ 2 / US$ 10 por millón). Cuesta unas 20 veces más, pero se paga solo en los casos que lo necesitan, y gasta 3 lecturas del cupo diario.
- **Sin Batch API:** la mitad de precio no compensa, porque el comercio está esperando y un lote puede tardar horas.
- Si el modelo se niega a responder (`stop_reason: "refusal"`) o falla, se responde 503 (`UNAVAILABLE`) y el comercio puede seguir con la planilla o la carga a mano.

### Costo bajo control
- **Cupo por comercio:** lecturas por día (para empezar, 10), editable desde el admin como el resto de la configuración del negocio. Nunca se define por variable de entorno.
- **Registro del gasto:** una tabla `ai_usage` guarda comercio, función (`menu.photo_import`), modelo, tokens de entrada y salida y el costo en micro-dólares de cada llamada. El admin ve el gasto del mes total y por comercio.
- Cada lectura se audita como `menu.photo_import`, con el resumen de lo que se importó.

### Configuración
- `OPENAI_API_KEY` como secreto de la API en Fly. Sin la clave, el botón no aparece y el resto funciona igual (lo mismo que el catálogo maestro).
- El identificador del modelo queda fijo en el código: cambiarlo es una decisión de producto, con su propio cambio y su medición.

### Cómo se mide si sirve
- Antes de activarlo, se arma un conjunto de **20 cartas reales** (fotos y PDF de distintos rubros). Para cada una se anotan los productos y precios correctos, y se mide el porcentaje de filas que quedan bien sin editar, con GPT-6 Luna y con el modelo del reintento. Si GPT-6 Luna no llega al umbral, se corre la misma prueba con Claude Haiku 5.5 antes de subir de nivel.
- Se activa si supera el 85 % de filas correctas. Si no llega, primero se ajusta el pedido (prompt) y después se prueba Claude Haiku 5.5.
- Ya en uso, se mide cuántas filas edita el comercio antes de confirmar y cuánto tarda en quedar publicado.

## Cómo quedó hecho (2026-12-15)
- **API:** módulo `ai` (cupo, `ai_usage`, `ai_settings`) y módulo `menu-photo` (`GET` y `POST /merchants/{id}/menu/photo-import`). El `POST` solo lee: publicar sigue siendo `POST …/menu/import`. Migración `0067`.
- **Filas dudosas:** lo que el modelo marca (precio ilegible o ambiguo, nombre dudoso, tamaños) y los precios de menos de $100 quedan **sin tildar**: no se cargan hasta que el comercio los corrige o los tilda. Con tamaños, va una sola fila con el precio más bajo.
- **Cupo:** se aparta antes de llamar al modelo, así dos lecturas a la vez no lo pasan. Si OpenAI no responde, la lectura se devuelve. Si respondió pero no sirvió (se negó o quedó cortada), se cobra igual, así que cuenta. Con cupo 0 el botón no aparece.
- **Fotos:** se mandan con `detail: "original"`, que es lo que OpenAI recomienda para leer texto, y con `store: false`. La API las achica y les saca los metadatos. El panel mantiene cada subida por debajo de 4 MB, porque Vercel rechaza más de 4,5 MB.
- **Tiempo:** la lectura se corta a los 110 segundos. Por eso `fly.toml` sube `idle_timeout` a 180 y la página del panel usa `maxDuration = 120`.
- **Catálogo maestro:** se propone una ficha solo si es la única que tiene todas las palabras del nombre y el mismo tamaño. La foto se pone solo a los productos nuevos.
- **Admin:** «Uso de IA» tiene el cupo diario y el gasto del mes por comercio.
- **PostHog:** `menu_photo_read` y `menu_photo_imported` (filas editadas, filas que quedaron afuera y segundos hasta confirmar).
- **Privacidad:** la pantalla avisa que las fotos las lee OpenAI. Falta en la política de privacidad del comercio, que todavía no está escrita.

### Para activarlo
1. Poner `OPENAI_API_KEY` en `services/api/.env` y armar una carpeta con una subcarpeta por carta: sus fotos y un `esperado.csv` con `Nombre;Precio`.
2. Correr `npm run menu:eval -w @pedilo/api -- C:/ruta/cartas` (con `--detail`, el modelo del reintento). Dice fila por fila qué falló, el porcentaje y el costo. Las filas marcadas para revisar cuentan como no acertadas.
3. Si supera el 85 %: `fly secrets set OPENAI_API_KEY=…` y desplegar la API y los paneles.

## Alternativas descartadas
- **Modelos de nivel medio o alto como principal** (Claude Sonnet 5.5 u Opus 5.5, GPT-6 Sol, Gemini 3.8 Flash): leen mejor cartas difíciles, pero cuestan entre 10 y 40 veces más. Quedan solo para el reintento.
- **Plan gratuito de Gemini:** no cuesta, pero Google usa los datos para mejorar sus productos y los límites de uso no sirven para producción.
- **OCR clásico (Tesseract) con reglas:** no tiene costo por uso, pero falla con cartas de diseño (columnas, precios alineados a la derecha, tipografías decorativas) y armar las reglas lleva más trabajo que integrar el modelo.
- **Crear el menú directo, sin revisión:** un precio mal leído es un pedido mal cobrado. La revisión del `dryRun` es obligatoria.

## Consecuencias
- Para un comercio de comida, cargar la carta pasa a ser sacar fotos, revisar y confirmar.
- Se suma la primera dependencia de IA (el SDK oficial de OpenAI, `openai`), aislada en un módulo que se puede apagar.
- La tabla `ai_usage` y el cupo editable sirven para las próximas funciones con IA: reclamos, reseñas o chat.
- Las fotos de las cartas pasan por OpenAI. Por API no se usan para entrenar modelos, pero hay que mencionarlo en la política de privacidad del comercio.
- Pendiente: variantes y extras en la importación (para planillas y cartas a la vez) y medir la búsqueda del catálogo maestro antes de pensar en embeddings.
