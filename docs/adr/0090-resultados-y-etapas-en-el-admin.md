# ADR 0090: Resultados y etapas en el admin

Estado: reemplazado en parte por el ADR 0093, que une las dos pantallas
Fecha: 2026-12-16

## Contexto

«Interesados» estaba armado para seguir contactos uno por uno. Lo que hace falta es saber hacia dónde ir y si la plata
de cada etapa rinde. Además, el formulario corto (ADR 0085) y el cuestionario (ADR 0089) se contaban por separado, y las
metas del plan (ADR 0088) solo se veían en el link del inversor.

## Decisión

- **Resultados (`/interest`):** un gráfico por pregunta para clientes, comercios y repartidores, y al final lo que
  escribieron, sin decir quién. «Compartir» reemplaza la sección de patrocinadores.
- **Los dos formularios se cuentan juntos** (`packages/domain/src/interest-results.ts`). Quien dejó su contacto cuenta una
  vez; si contestó lo mismo en los dos, vale el cuestionario. «Qué pedirían» sale solo del formulario corto: no se suma
  al cuestionario.
- **Los pedidos de los últimos 30 días** se muestran como frecuencia, con la misma escala del formulario corto.
- **Porcentajes recién con 5 respuestas.** El informe no muestra las preguntas con menos.
- **Etapas (`/stages`):** metas, gasto e ingresos de cada una, y encuestados por semana. Los gastos y el plan se cargan en
  `/stages/plan`.
- **Contactos:** los comercios van a la lista de comercios y los clientes a `/customers` (ADR 0092).
- **Uso de IA** (ADR 0075) es una pestaña de Métricas.
- **Configuración** es un solo botón del menú, con un submenú: Ciudades, Categorías, Tarifas y Publicidad. «Dinero»
  desaparece y Promos de Voyya pasa a Operación.
- **Se van los estados de cada persona** (Nuevo, Contactado, Sumado…) y el armador de links de campaña. Reemplaza esa
  parte del ADR 0087. Las metas cuentan comercios y repartidores aprobados en Voyya, no marcados a mano.
- **El origen (`?origen=`) se sigue guardando,** aunque no tiene pantalla propia. Las localidades tampoco se muestran.

## Consecuencias

- La respuesta de `/public/sponsor-report` cambia de forma y `/admin/surveys` deja de existir. La API, el admin y la web
  se publican juntos: con la API nueva, el informe y el panel viejos fallan hasta que se publican los suyos.
- La columna `interest_signups.stage` queda sin uso. Se borra en otra migración, con la API nueva ya publicada.
- Quien contestó sin dejar celular ni email suma en los resultados, pero no aparece en ninguna lista.
- Las metas de aprobados miran la cantidad de hoy, también en una etapa terminada.
