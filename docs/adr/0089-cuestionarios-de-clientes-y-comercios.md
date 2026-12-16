# ADR 0089: Cuestionarios de clientes y comercios

Estado: aceptado
Fecha: 2026-12-16

## Contexto

El formulario corto (ADR 0085) junta contactos, pero no dice cómo piden y venden hoy en Tostado. Hace falta saberlo
antes de visitar comercios, y que el propio cuestionario les haga ver lo que pierden.

## Decisión

- **`/encuesta` y `/encuesta/comercios` pasan a ser cuestionarios** de una pantalla por tema. El formulario corto sigue
  en la página de inicio, en `/comercios` y para repartidores.
- **Las preguntas se definen una sola vez, en `packages/domain/src/surveys.ts`.** La web las muestra, la API las valida y
  el admin las cuenta. A quien no tuvo pedidos no se le pregunta por ellos.
- **Primero se pregunta cómo trabajan hoy y después se cuenta qué es Voyya.** Lo contestado después se muestra aparte:
  no mide lo que la gente ya buscaba.
- **El comercio ve su propia cuenta:** pedidos caídos por semana × lo que vale uno × 52 / 12, para abajo a $5.000. Es lo
  que deja de vender, no su ganancia.
- **Los precios se dicen:** $300 de tarifa al cliente y $25.000 por mes después del mes gratis. También en las páginas que
  ofrecen «sin comisión».
- **Se contesta sin dejar datos**, salvo el comercio que elige un próximo paso. Con contacto, la persona entra a
  «Interesados» y cuenta una vez. Las respuestas del formulario corto no se pisan.
- **Tabla `survey_responses`**, con las respuestas en `jsonb`. Al borrar a una persona se borra su cuestionario.
- **El informe para patrocinadores** muestra totales recién con 5 respuestas. Los textos escritos y los comercios que la
  gente nombra se ven solo en el admin.

## Consecuencias

- Migración `0075_cuestionarios`. La API se publica antes que la web.
- Las respuestas anónimas pueden repetirse. El panel y el informe lo aclaran.
- Cambiar la clave de una pregunta o de una opción deja afuera del conteo a las respuestas viejas. Cambiar el texto, no.
