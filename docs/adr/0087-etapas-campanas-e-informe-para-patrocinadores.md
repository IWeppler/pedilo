# ADR 0087: Etapas, campañas e informe para patrocinadores

Estado: aceptado
Fecha: 2026-12-16

## Contexto

Los formularios del ADR 0085 juntan interesados, pero faltaba seguir a cada uno, medir campañas y mostrarle los
resultados a un patrocinador. La home va a pasar a ser el market, así que los formularios necesitan páginas propias.

## Opciones consideradas

- **Un editor de formularios como Google Forms**: mucho trabajo para tres formularios que casi no cambian. Se descartó.
- **Darle al patrocinador un usuario del admin**: vería datos personales. Se descartó por un link con solo totales.

## Decisión

- **Páginas sueltas en la web:** `/encuesta`, `/encuesta/comercios` y `/encuesta/repartidores`, solo con el
  formulario. El admin arma el link de cada campaña (`?origen=`) y ve cuántos anotó y cuántos sumó cada una.
- **Etapas:** Nuevo, Contactado, Reunión o demo, Sumado y Descartado. Las cambia el admin y quedan en la auditoría
  sin datos personales. Si la persona vuelve a completar el formulario, conserva su etapa.
- **Informe para patrocinadores** en `/informe#t=<token>`:
  - El admin crea un link por patrocinador, con vencimiento, y lo puede cerrar. Se guarda solo el hash del token.
    Va después del `#`, así no queda en los registros del servidor.
  - Muestra totales, nunca personas. Las localidades con menos de 5 respuestas van juntas, sin nombre.
  - Separa lo que la gente dice de lo que pasó. Los pedidos reales aparecen solo si el admin pone desde qué día
    contarlos, para no mostrar los de prueba. No incluye montos vendidos.

## Consecuencias

- Migración `0072_etapas_e_informe`: columna `interest_signups.stage` y tabla `sponsor_links`.
- Una persona descartada deja de contar en «contactados»: el informe mira la etapa actual, no el recorrido.
- No se miden las visitas a los formularios, así que no se sabe qué parte los completa.
- Publicar primero la API, después el admin y la web.
