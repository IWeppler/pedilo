# 0062 — Analítica de producto con PostHog

- **Estado:** Aceptada
- **Fecha:** 2026-12-04

## Contexto
Sentry dice qué se rompe (ADR 0061), pero no qué hace la gente: cuántos abren la app, ven un comercio, arman el carrito y piden, y en qué paso se van. La hoja Decisiones eligió PostHog (backlog 19.1, 19.2, 19.3 y 19.7). Con el volumen del piloto entra en el plan gratis (1 millón de eventos por mes).

## Decisión
**Plan de eventos tipado** (`packages/domain/src/analytics.ts`):
- Una lista cerrada de eventos con sus propiedades. La app y la API mandan eventos solo con un `track` tipado con esa lista, así que un evento o una propiedad que no está en el plan no compila.
- Nombres en snake_case. Comercio y ciudad van por slug (`merchant_slug`, `city_slug`), que conocen la app y la API: el embudo se corta igual de los dos lados.

**Embudo del cliente** (19.3):
1. `application_opened`: apertura o vuelta al primer plano, después de verificar la preferencia de uso. Reemplaza `Application Opened` del SDK a partir de esta implementación.
2. `merchant_viewed`.
3. `product_added`.
4. `checkout_submitted`. Si la API rechaza el pedido, `checkout_failed` lleva el motivo.
5. `order_placed`: el pedido llegó al comercio. Lo manda la API: al crearlo si se paga al recibir, al aprobarse el pago si es con tarjeta.
6. `order_delivered`, o `order_cancelled` con el estado y quién lo cortó. También los manda la API.

Los pasos 5 y 6 salen del servidor porque la app no puede asegurarlos: el cliente puede cerrarla antes. Van con el id del cliente, el mismo con el que la app se identifica, así PostHog une los dos lados.

**App del cliente** (`posthog-react-native`):
- Las pantallas se registran por ruta de expo-router (`merchant/[slug]`), no por URL.
- Sin captura de toques ni grabación de sesiones. La grabación es el 19.14, aparte.
- Sin `EXPO_PUBLIC_POSTHOG_KEY` no se manda nada.

**API** (`posthog-node`):
- Los eventos se mandan en lotes y en segundo plano: nunca frenan ni rompen un pedido. Al apagar el proceso se manda lo que quedó en la cola.
- Sin `POSTHOG_API_KEY` no se manda nada.

**Datos personales (Ley 25.326, 19.7):**
- Nunca se mandan nombre, teléfono, email, dirección ni texto libre. Solo ids, montos, enums y contadores.
- Las personas se identifican solo por el id de usuario.
- En «Cuenta» está el interruptor «Compartir datos de uso», prendido por defecto. Al apagarlo:
  - la app deja de mandar eventos;
  - se guarda en `customer_profiles.analytics_opt_out` (`PUT /v1/customer/me/analytics`);
  - la API deja de mandar los eventos de los pedidos de esa cuenta.
- La política de privacidad tiene que nombrar la analítica: queda en la revisión legal (SPEC, antes del piloto pago).

## Consecuencias
- Los eventos del servidor salen dentro de la transacción del cambio de estado. Si esa transacción se deshace, cosa rara, el evento ya salió. Es analítica, no contabilidad: los números de negocio (19.4) se sacan de la base.
- Admin queda expresamente fuera del alcance: no incorpora SDK, eventos ni controles de PostHog.

## Ampliación del 2026-12-07 (19.1–19.7, sin admin)

### Cobertura y privacidad

- `AnalyticsSession` en `packages/domain` coordina identidad y preferencia. Bloquea eventos antes de conocer la cuenta, al salir y al desactivar el envío, incluso si hay una activación del SDK todavía pendiente. Un fallo de analítica no interrumpe la app.
- Las apps móviles crean el SDK solo después de verificar que la cuenta comparte datos. Usan `expo-sqlite` como almacenamiento del SDK para conservar su cola sin conexión. No se habilitan captura de toques, grabación ni captura automática de errores.
- Clientes y repartidores registran `application_opened` y `screen_viewed`, con rutas de Expo Router sin parámetros. La ciudad se registra como `city_slug` en ambos lados del embudo; se corrige el anterior `city_id` que contenía un slug.
- Repartidores registran disponibilidad, aceptar/rechazar ofertas y estados confirmados por la API. La cola de cambios de estado mide `seconds_queued` y nunca envía PIN, motivo, texto de chat, coordenadas o direcciones.
- Comercios usa `posthog-js`, sin autocapture, URLs, referrers, grabación, encuestas ni captura automática de errores. Las pantallas se agrupan por sección y se identifican solo con el UUID de la cuenta. Las acciones de pedidos se registran desde la API para el actor `MERCHANT`; se respeta su propia preferencia. Los actores `ADMIN` no generan eventos de uso de comercio.
- «Compartir datos de uso» está en Cuenta del cliente, Perfil del repartidor y el menú de cuenta del comercio, incluido el selector de comercios. El control muestra los errores de guardado. Activar espera la confirmación del servidor; desactivar bloquea el envío local de inmediato.
- Repartidores y comercios guardan preferencias separadas por cuenta y aplicación en `usage_preferences`, mediante `GET/PUT /v1/me/analytics/{courier|merchant}`. El cliente conserva su contrato existente. Ningún endpoint permite modificar la preferencia de otra cuenta.
- Se desactiva la geolocalización por IP en los tres SDK y en la API. Las métricas técnicas son agregadas y no llevan identidad de personas.

### Operación y salud técnica

- `order_progressed` mide el tiempo en cada estado y desde `PLACED`, además de aceptación, preparación y reparto desde `READY`. Distingue pedidos programados: los tableros de duración excluyen su espera intencional.
- `api_health` agrega por minuto los requests, errores 4xx/5xx, suma y máximo de latencias por método y plantilla de ruta. No envía URL real, query string, cuerpo, encabezados ni token. Solo incluye rutas públicas, de clientes, repartidores y comercios; omite rutas del admin.
- `worker_run` registra duración, elementos procesados y éxito de cada worker. Un ciclo vacío exitoso se limita a un heartbeat cada cinco minutos. Los errores siguen en Sentry; PostHog no reemplaza el diagnóstico de errores.
- Pedidos completados, monto, ticket medio y pérdidas se pueden explorar desde los eventos. Estos números respetan el opt-out y pueden diferir de los reportes contables de la base, que siguen siendo la fuente de verdad del negocio.

### Configuración y verificación

1. Aplicar la migración `0052_preferencias_de_uso` con el procedimiento normal de despliegue (`npm run db:migrate -w @pedilo/api`).
2. Usar el mismo proyecto de PostHog: `POSTHOG_API_KEY`/`POSTHOG_HOST` en API, `EXPO_PUBLIC_POSTHOG_KEY`/`EXPO_PUBLIC_POSTHOG_HOST` en ambas apps, `NEXT_PUBLIC_POSTHOG_KEY`/`NEXT_PUBLIC_POSTHOG_HOST` en comercio. Las variables públicas se incluyen al compilar. Sin clave no se envían eventos.
3. Previsualizar los tableros sin red: `npm run analytics:dashboards -w @pedilo/api`. Incluye Clientes (embudo por ciudad, activos semanales y negocio), Operación (mediana/p95, uso de repartidores/comercios y cola) y Salud técnica (errores, latencias y workers).
4. Para crearlos o actualizarlos en PostHog: configurar `POSTHOG_PERSONAL_API_KEY` con permisos de lectura/escritura de dashboards e insights, `POSTHOG_PROJECT_ID` y, para EU o alojamiento propio, `POSTHOG_MANAGEMENT_HOST`. Ejecutar el mismo comando con `-- --apply`. La clave personal es secreta y solo se usa en ese proceso: no va en las apps. Se reutilizan nombres exactos, se pagina y se detiene ante duplicados; los demás tableros no se modifican.
5. Verificar en el entorno de prueba la secuencia apertura → comercio → producto → checkout → pedido recibido → entregado/retirado. Usar la misma cuenta y ciudad; apagar el envío, reiniciar y comprobar que no aparecen eventos de esa cuenta. Repetir en repartidores y comercio. Verificar cierre de sesión y cambio de cuenta; nunca deben mezclarse identidades.

No se aplican migraciones ni se crean tableros reales al compilar o correr los tests. La publicación, las claves y la prueba real en dispositivos/Live Events son pasos de puesta en marcha. La revisión de la política de privacidad sigue pendiente como ya se indicó arriba.

Para comprobar las credenciales y la conexión desde la API: `npm run analytics:check -w @pedilo/api`. Envía un único evento `analytics_integration_checked`, con identidad técnica y sin perfil de persona, y exige una respuesta HTTP exitosa de ingestión. No genera pedidos ni pasos del embudo. El comando confirma la aceptación de la solicitud; la aparición en Live Events y el recorrido real de las aplicaciones se verifican aparte. Después de cambiar las variables públicas hay que reiniciar Metro y recompilar/reiniciar el panel para que se incluyan en las aplicaciones.

Referencias: [SDK React Native](https://posthog.com/docs/libraries/react-native), [SDK web](https://posthog.com/docs/libraries/js), [Insights API](https://posthog.com/docs/api/insights), [Dashboards API](https://posthog.com/docs/api/dashboards).

### Embudo por ciudad y por semana

Para [Clientes](https://us.posthog.com/project/798588/dashboard/2471208) se definen dos vistas de la misma secuencia: apertura → comercio → producto agregado → checkout → pedido recibido → entregado o retirado. Una muestra el abandono entre pasos por ciudad; la otra, la evolución de la conversión por semanas de entrada y ciudad. La ventana para completar los seis pasos es de siete días y el rango inicial es de treinta días. La agrupación semanal no cambia esa ventana de conversión.

Estado de sincronización: completada y verificada en PostHog el 2026-12-07. Clientes tiene ocho gráficos, incluidas ambas vistas del embudo; Operación tiene siete y Salud técnica, cuatro: diecinueve en total. Se comprobaron los nombres, la ausencia de duplicados y las consultas guardadas, incluidos intervalo semanal, seis pasos, ciudad y atribución. `npm run analytics:dashboards -w @pedilo/api -- --verify` repite esa comprobación sin modificar el servicio; `--apply` sincroniza y verifica. Los reintentos automáticos por fallos de red se limitan a lecturas para evitar duplicar recursos tras una escritura de resultado desconocido.

La ciudad se atribuye al último evento disponible (`last_touch`), para contemplar aperturas en las que todavía no se había elegido una ciudad. Los cuatro primeros pasos son de `customer` y los últimos dos de `api`, unidos por el identificador de la cuenta. `order_delivered` incluye entrega y retiro.

Los gráficos se pueden guardar sin eventos. Queda pendiente validar con tráfico real los conteos, la continuidad de la identidad y la ciudad, las diferencias entre semanas y el respeto de las preferencias. Las cohortes recientes pueden seguir recibiendo conversiones durante siete días. No generar pedidos ficticios para completar los gráficos ni interpretar ausencia de datos como conversión cero. El evento `analytics_integration_checked` solo acredita recepción técnica y no participa en este embudo.

### Cláusula propuesta para la política de privacidad — pendiente de revisión legal

La redacción lista para incorporar y los puntos de revisión están en [Analítica: cláusula para la política de privacidad](../privacidad-analitica.md), enlazada desde la SPEC. Ese archivo es la fuente del texto para revisión y evita mantener versiones distintas de la cláusula en este ADR. La revisión legal, la aprobación y la publicación siguen pendientes; no se encontró una política pública para editar en el repositorio.

Referencias para revisar los controles y las vistas: [privacidad de Product Analytics](https://posthog.com/docs/product-analytics/privacy), [consultas de embudos](https://posthog.com/docs/api/queries), [embudos](https://posthog.com/docs/product-analytics/funnels).
