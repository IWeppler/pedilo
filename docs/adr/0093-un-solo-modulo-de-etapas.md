# ADR 0093: Un solo módulo de Etapas, con Validación y decisiones

Estado: aceptado
Fecha: 2026-12-17

## Contexto

Resultados y Etapas eran dos pantallas (ADR 0090), pero responden lo mismo: si conviene seguir. Las encuestas no tenían
metas y nada registraba por qué se pasaba de una etapa a otra.

## Decisión

- **Todo está en Etapas (`/stages`).** Cada etapa muestra sus metas, la plata, la decisión y la evidencia. `/interest`
  redirige ahí. Métricas sigue aparte.
- **La primera etapa es Validación** y mide las encuestas. A un plan ya guardado se la suma un botón del editor
  (`withValidation`); no cambia la plata de las demás.
- **Las metas son los criterios para avanzar.** Se muestran una sola vez.
- **Una etapa termina cuando un admin decide** avanzar, extender o frenar, con un motivo
  (`POST /admin/launch-plan/stages/:index/decision`). La fecha avisa que hay que decidir, pero no pasa de etapa. Mientras
  nadie decide, los gastos y los pedidos siguen contando en la etapa vencida.
- **Al decidir se acomodan las fechas,** para que no haya días sin etapa ni etapas que se pisen.
- **Un comercio está listo para vender** si aparece en la app, tiene horarios y al menos un producto disponible. Se calcula
  solo: nadie lo marca a mano.
- **Los pedidos con problemas** son los que llegaron al comercio y no se completaron, más los que tuvieron un reclamo. Un
  pago que nunca se confirmó no cuenta.
- **Se comparte con dos versiones:** la de inversor incluye el plan, los gastos, las metas y las decisiones; la de
  patrocinador, no.

## Consecuencias

- Un plan con varias etapas ya empezadas queda en la primera hasta que se decide avanzar en cada una.
- Una decisión equivocada se quita desde el editor del plan, y hay que revisar las fechas a mano.
- "Comercios listos" es el número de hoy: no se guarda cuántos había al terminar la etapa.
