# ADR 0089: Cuestionarios de clientes y comercios

Estado: aceptado
Fecha: 2026-12-16

## Contexto

El formulario corto (ADR 0085) junta contactos, pero no dice cómo piden y venden hoy en Tostado. Hace falta saberlo
antes de visitar comercios, y que el propio cuestionario les haga ver lo que pierden.

## Decisión

- **`/encuesta` deja elegir** entre `/encuesta/clientes` y `/encuesta/comercios`: hasta 7 y 10 pantallas, sin menú ni pie.
  La página nunca supera el alto del celular y avanza sola cuando ya no queda nada por elegir. El formulario corto sigue
  en la página de inicio, en `/comercios` y para repartidores.
- **Las preguntas se definen una sola vez, en `packages/domain/src/surveys.ts`.** La web las muestra, la API las valida y
  el admin las cuenta. A quien no tuvo pedidos no se le pregunta por ellos.
- **Primero se pregunta cómo trabajan hoy y después se cuenta qué es Voyya.** Lo contestado después se muestra aparte:
  no mide lo que la gente ya buscaba.
- **El comercio ve su propia cuenta:** pedidos caídos por semana × lo que vale uno × 52 / 12, para abajo a $5.000. Es lo
  que deja de vender, no su ganancia.
- **No se sugiere un precio.** Se pregunta cómo preferirían pagar (fijo, comisión, abono) y cuánto les parecería justo, con
  texto libre. Por eso el inicio y `/comercios` tampoco muestran montos ni prometen «sin comisión»: el precio se está
  definiendo y se dice antes de empezar.
- **Al comercio se le pregunta qué resolvería primero antes de contarle qué es Voyya.** Al contarlo, se le dice que el menú
  lo cargamos nosotros con sus fotos, o el sistema con IA (ADR 0075).
- **Se contesta sin dejar datos.** El nombre y el celular son opcionales, y no se pide localidad ni permiso para
  promociones. Con contacto, la persona entra a «Interesados» y cuenta una vez. Quien
  deja solo su nombre, o el comercio que no deja celular, se ve en los resultados del cuestionario. Las respuestas del formulario corto no se pisan.
- **Tabla `survey_responses`**, con las respuestas en `jsonb`. Al borrar a una persona se borra su cuestionario.
- **El informe para patrocinadores** muestra totales recién con 5 respuestas. Los textos escritos se ven solo en el admin.

## Consecuencias

- Migraciones `0075_cuestionarios` y `0076_cuestionarios_sin_nombre_ni_localidad` (nombre y localidad pasan a ser opcionales). La API se publica antes que la web.
- Las respuestas anónimas pueden repetirse. El panel y el informe lo aclaran.
- Cambiar la clave de una pregunta o de una opción deja afuera del conteo a las respuestas viejas. Cambiar el texto, no.
