# Pedilo — Roadmap y avance

Seguimiento del roadmap del [SPEC §13](SPEC.md#13-roadmap-hitos-y-puertas-de-salida). Se actualiza al cerrar cada tanda de trabajo.
Leyenda: ✅ hecho · 🟡 parcial · ⬜ pendiente · ⛔ bloqueado.

**Última actualización:** 2026-11-26

## Resumen

| Fase | Estado | Puerta |
|---|---|---|
| 0 — Viabilidad | ✅ Dada por cerrada (2026-11-26) | G0 ✅ |
| 1 — Plataforma y catálogo | 🟡 Casi completa | — |
| 2 — Primer pedido real | 🟡 Pedido sin dinero funcionando | G1 ⬜ · G3 ⬜ |
| 3 — Reparto | 🟡 backend y app listos, falta probar en dispositivos | G2 🟡 (probado en API) |
| 4 — Piloto Tostado | ⬜ | G4 ⬜ |
| 5 — Lanzamiento público | ⬜ | G5 ⬜ |

## Fase 0 — Viabilidad

Dada por cerrada el 2026-11-26: no se sigue como tarea pendiente. La prueba real de Mercado Pago pasó a la Fase 2 y el ADR de hosting a la Fase 4.

- ✅ ADRs técnicos iniciales: [0001](adr/0001-monorepo-npm-workspaces.md)–[0007](adr/0007-pedidos-invitado-sin-dinero.md).

## Fase 1 — Plataforma y catálogo (E1, E2)

Hecho:
- ✅ Monorepo (npm workspaces), API Fastify + Drizzle + Postgres, contrato OpenAPI y cliente tipado.
- ✅ Auth con verificación de JWT (tokens locales de desarrollo), roles en nuestra base, auditoría de acciones.
- ✅ Admin: ciudades, categorías (rubros con tope de comisión, árbol de productos), cola de revisión de comercios.
- ✅ Alta de comercio: datos con CUIT, sucursales, horario semanal, zonas de envío, envío a revisión, aprobación/rechazo con motivo.
- ✅ Catálogo: secciones, productos, variantes, grupos de opciones, pausar/archivar; menú público.
- ✅ Datos de demo para desarrollar la UI ([DESARROLLO-UI.md](DESARROLLO-UI.md)).
- ✅ Proyecto Supabase creado (`btezhwbhgttfbmtccqvd`) y conectado al MCP de Claude Code (`.mcp.json`).

Falta:
- ✅ Supabase como base: migraciones `0000`–`0004` aplicadas (18 tablas, RLS activado sin políticas para cerrar la Data API), `DATABASE_URL` por el session pooler (`aws-1-us-west-2`) y seed base cargado (Tostado + 5 rubros).
- 🟡 Supabase Auth en los paneles de comercio y admin: login con link al email (PKCE), sesión refrescada en `proxy.ts`, API verificando tokens por JWKS (`SUPABASE_URL` activa). Sin las variables de Supabase los paneles siguen con token de desarrollo. Falta probarlo de punta a punta con un email real y cargar las Redirect URLs en Supabase.
- ✅ CI en GitHub Actions (`.github/workflows/ci.yml`): typecheck, lint, contrato de la API al día, tests y build de los paneles en cada push a main y cada PR.
- ✅ Fotos de productos, logo y portada: subida desde el panel, reprocesadas a WebP sin metadatos, disco local en desarrollo y Supabase Storage en producción ([ADR 0017](adr/0017-fotos-y-almacenamiento.md)). Bucket `media` creado en Supabase (público, solo WebP, hasta 2 MB), probado contra el proyecto real: subir, leer por URL pública y borrar.
- ✅ Cierres excepcionales por sucursal: feriados y vacaciones ([ADR 0018](adr/0018-cierres-excepcionales.md)). ✅ Suspender y reactivar comercios desde el admin.
- Fuera del MVP: invitar operadores al comercio (un solo usuario por comercio en el MVP).
- ✅ Tipo de producto (categoría global) al cargar cada producto en el panel; tipos de comida en el inicio de la app elegidos por el admin ([ADR 0027](adr/0027-tipos-de-comida.md)).
- 🟡 **Emails del MVP** ([ADR 0032](adr/0032-emails-al-cliente.md)): emails propios de la API por outbox con Resend (pedido aceptado, rechazado, cancelado por el comercio o vencido, y novedades del reclamo), con reintentos y sin duplicados. Falta: verificar el dominio en Resend, cargar `RESEND_API_KEY` y `EMAIL_FROM` en Fly, y poner Resend como SMTP de Supabase (confirmación y contraseña; hoy sale por Gmail).

## Fase 2 — Primer pedido real (E3, E4, E5, E7)

Hecho:
- ✅ App del cliente: ciudad, comercios abiertos por rubro, búsqueda, menú, producto con precio en vivo, carrito, checkout (retiro/envío) y seguimiento.
- ✅ Pedidos como invitado en efectivo ([ADR 0007](adr/0007-pedidos-invitado-sin-dinero.md)): precios recalculados en el servidor, idempotencia, snapshots, estados con historial.
- ✅ Tablero de pedidos del comercio: aceptar/rechazar con motivo, preparar, listo, en camino, entregado/retirado; refresco cada 10 s.

Falta:
- ⬜ Probar la app en un celular real con Expo Go.
- 🟡 Cuenta del cliente con Google, Apple o email y contraseña ([ADR 0026](adr/0026-cuenta-del-cliente-google-apple.md)): obligatoria desde la primera pantalla, registro con nombre, teléfono y dirección; el checkout no pide datos. Identidad verificada por email (link de confirmación, sin SMS). Con «¿Olvidaste tu contraseña?» (link por email y pantalla para elegir la nueva). Falta activar Google y Apple y las Redirect URLs en Supabase y probarlo en dispositivos.
- ✅ Montos sin decimales en la app del cliente (`formatARSWhole`).
- ✅ Categorías del inicio administrables desde el admin (nombre, posición y visibilidad), con rubros y productos en un solo orden; promociones con imagen de fondo sobre el 62% del ancho ([ADR 0065](adr/0065-categorias-del-inicio-y-promociones.md)). Migración 0054 aplicada a la base configurada (2026-12-07); falta publicar API, admin y app.
- ✅ Pedir para otra persona: nombre y teléfono de quien recibe, visibles en seguimiento, comercio y reparto ([ADR 0064](adr/0064-datos-de-quien-recibe.md)); migración 0053 aplicada a la base configurada (2026-12-07). Falta publicar la API y los clientes.
- ✅ Búsqueda tolerante a errores en comercios y cartas (2.6), y «Lo más pedido» por ciudad en el inicio (2.3): hasta seis productos con tres o más pedidos completados en los últimos 14 días ([ADR 0063](adr/0063-busqueda-tolerante-y-populares-por-ciudad.md)).
- ✅ «Pedir de nuevo» arma el carrito con productos, cantidades y opciones del pedido anterior; recalcula los precios con la carta vigente y avisa qué productos ya no se pueden agregar.
- ✅ Inicio de la app: platos para probar, volver a pedir, una sola lista con orden y filtros, pestaña «Cuenta» ([ADR 0028](adr/0028-inicio-de-la-app-del-cliente.md)). ✅ Tiempo estimado, «Abre 20:00 · Programá» y «Nuevo» ([ADR 0029](adr/0029-tiempo-estimado-apertura-y-nuevos.md)). ✅ Promos («Descuentos» y banner). calificaciones («Mejor puntuados», «4,5 o más»), «Lo más pedido».
- 🟡 Avisos al comercio ([ADR 0008](adr/0008-avisos-comercio-y-vencimientos.md)): pulso cada 5 s, alarma con sonido, notificación del sistema y «Visto» en todas las páginas del comercio. Web Push con la pestaña cerrada y outbox durable ([ADR 0009](adr/0009-web-push-y-outbox.md)). Falta: prueba en campo (PC y Android con pantalla apagada), `notification_seen` y realtime → puerta **G3**.
- ✅ Vencimiento automático de pedidos no aceptados: plazo por pedido (15 min por defecto) y worker en la API ([ADR 0008](adr/0008-avisos-comercio-y-vencimientos.md)).
- ✅ Rate limiting de pedidos anónimos: por IP (en memoria) y por teléfono (en la base) ([ADR 0010](adr/0010-limites-anti-abuso-pedidos.md)).
- ✅ Pedidos programados: franjas de 30 min dentro del horario, anticipación mínima, días hacia adelante y cupo por franja ([ADR 0011](adr/0011-pedidos-programados-y-transferencia.md)).
- ✅ Transferencia como medio de pago: alias/CBU del comercio copiado al pedido y confirmación manual del cobro en el panel ([ADR 0011](adr/0011-pedidos-programados-y-transferencia.md)). ✅ Comprobante opcional del cliente ([ADR 0043](adr/0043-comprobante-de-transferencia.md)).
- 🟡 Pago con Mercado Pago y reembolsos (E5): Split 1:1 con OAuth, cobro, webhook y reembolsos en la API, Card Payment Brick en la app y conexión en el panel ([ADR 0021](adr/0021-mercado-pago-split.md)). Falta la prueba real con túnel https: liquidación, reembolso total/parcial y saldo insuficiente → puerta **G1**.
- ✅ Planes, comisiones y ledger (E9): pricing versionado en la base, plan por comercio con historial, comisión por tramos y tope congelada en cada pedido, devengo al completar, ajustes del admin, simulador ([ADR 0012](adr/0012-planes-comisiones-y-ledger.md)).
- ✅ Liquidación semanal: corte los lunes, vencimiento, pagos parciales registrados por el admin, estado derivado y todo append-only ([ADR 0013](adr/0013-liquidacion-semanal.md)).
- ✅ Errores y trazas con Sentry en la API y el panel de comercios ([ADR 0061](adr/0061-sentry.md)). El 2026-12-10 se sumó el panel del admin ([ADR 0061](adr/0061-sentry.md)); las apps móviles también lo tienen.
- ✅ PostHog en clientes, repartidores, comercios y API: eventos tipados, preferencias de uso, tiempos operativos y salud técnica; admin excluido ([ADR 0062](adr/0062-analitica-de-producto.md)). Tres tableros sincronizados y 19 gráficos verificados, incluido el embudo por ciudad y su evolución semanal. [Cláusula de analítica](privacidad-analitica.md) redactada y lista para revisión legal. Pendientes: validar el recorrido con eventos reales, aprobar legalmente el texto e incorporarlo a la política pública.
- ✅ Pedidos en vivo y alertas del admin: pedidos que el comercio no vio en 3 minutos (aviso en el navbar con sonido y Web Push con la pestaña cerrada), reembolsos bloqueados y webhooks de Mercado Pago con error ([ADR 0060](adr/0060-pedidos-en-vivo-y-alertas-del-admin.md)).
- ✅ Sin comisión por pedido: tarifa de servicio de $300 que paga el cliente y cuota de $25.000 por mes de cada comercio, con pagos registrados por el admin, límite de deuda por cobros en efectivo o transferencia y reporte de diferencias de cobro ([ADR 0066](adr/0066-tarifa-de-servicio-y-cuota-mensual.md), reemplaza al 0033).
- ✅ Pago de la cuota y las liquidaciones desde el panel con link de Mercado Pago, y mora escalonada: aviso el día 1, advertencia el día 5 y pausa automática el día 10, que se levanta al pagar ([ADR 0068](adr/0068-pago-del-comercio-y-mora.md)).
- ⬜ Anulación de pagos (devolución o contracargo), devolver lo que quedó sin imputar y revisión legal de la pausa automática.

## Fase 3 — Reparto (E6)

- ✅ Módulo `deliveries` desacoplado de pedidos (SPEC §9.0): comandos y eventos en la misma transacción, ofertas con aceptación atómica, estados del repartidor con deduplicación, moderación de repartidores y pedir repartidor desde el panel ([ADR 0014](adr/0014-reparto-desacoplado-y-ofertas.md)).
- ✅ App del repartidor (`apps/courier-mobile`): login por código, registro, disponibilidad, ofertas, aceptación, estados de retiro/entrega con cola persistente sin señal ([ADR 0015](adr/0015-app-repartidor.md)).
- ⬜ Puerta **G2** en dispositivos reales: dos repartidores disputando una oferta, desconexión y recuperación (SPEC §9.3).
- ✅ PIN de entrega y cuenta comercio↔repartidor ([ADR 0016](adr/0016-pin-de-entrega-y-cuenta-con-repartidores.md)).
- ✅ Seguimiento en vivo: el repartidor comparte su ubicación solo durante el reparto (también en segundo plano con build propio); el comercio la ve en el panel y el cliente en un mapa desde que el pedido sale ([ADR 0022](adr/0022-seguimiento-en-vivo.md)). Falta la clave de Google Maps para los builds y probarlo en la calle (G2).
- ✅ Punto exacto de entrega: el cliente confirma su puerta moviendo el mapa; el repartidor navega a ese punto y el seguimiento muestra casa y repartidor ([ADR 0023](adr/0023-punto-exacto-de-entrega.md)).
- ✅ Autocompletado de direcciones con OpenStreetMap en el registro y en «Nueva dirección»: si el mapa tiene la altura, el punto queda marcado ([ADR 0069](adr/0069-autocompletado-de-direcciones.md)). Google Places queda escrito y comentado hasta probarlo.
- 🟡 Push al cliente y al repartidor ([ADR 0020](adr/0020-avisos-y-metricas-de-reclamos.md), [ADR 0025](adr/0025-push-de-ofertas-al-repartidor.md)): Firebase tiene registrados `ar.voyya.customer` y `ar.voyya.courier`; cada proyecto EAS tiene su `google-services.json` y la credencial FCM V1 asignada. Falta generar builds propios y probar las push con la pantalla bloqueada (G2). ✅ Push del chat en las tres partes ([ADR 0058](adr/0058-chat-del-pedido.md)) y de las incidencias del reparto al comercio ([ADR 0067](adr/0067-avisos-de-incidencias-del-reparto.md)).

## Fase 4 — Piloto Tostado (E8, E9, E10, E11)

- ✅ Reclamos: el comercio propone, el cliente acepta o no, Pedilo interviene si se escala o vence el plazo; devolución registrada con ajuste de comisión ([ADR 0019](adr/0019-reclamos.md)).
- ✅ Avisos de reclamos (Web Push al comercio, Expo Push al cliente) y métricas por comercio ([ADR 0020](adr/0020-avisos-y-metricas-de-reclamos.md)). Falta build propio de la app (EAS) para que lleguen al cliente.
- ⬜ Chat por pedido (SPEC §11.1).
- ✅ Comisión por tramos aplicada a pedidos + simulador para el comercio (ADR 0012).
- ✅ Promociones del comercio: ofertas automáticas y cupones con código, cupo atómico y reversa en cancelaciones ([ADR 0030](adr/0030-promociones-del-comercio.md)). ✅ 2x1 y 3x2 ([ADR 0045](adr/0045-promos-nxm.md)). ✅ Combos ([ADR 0046](adr/0046-combos.md)). ✅ Promos pagadas por Pedilo ([ADR 0047](adr/0047-promos-de-pedilo.md)).
- ✅ Calificaciones de comercios: una por pedido terminado, 14 días de plazo y promedio público desde 5 ([ADR 0031](adr/0031-calificaciones-de-comercios.md)). ✅ Calificar repartidores y el retiro ([ADR 0044](adr/0044-calificar-repartidores-y-retiro.md)).
- 🟡 Hosting ([ADR 0024](adr/0024-hosting.md)): API en Fly.io São Paulo, en `https://pedilo.fly.dev` desde el 2026-11-27 (deploy a mano con `fly deploy`). Faltan: secretos de Mercado Pago, paneles en Vercel (y `CORS_ORIGINS`), deploy desde CI. Actualizaciones en vivo por SSE ([ADR 0059](adr/0059-actualizaciones-en-vivo-sse.md)): requieren el dominio del panel en `CORS_ORIGINS`.
- ⬜ Builds de prueba de las apps (APK por EAS, distribución interna) hasta subirlas a Play Store.
- 🟡 Requisitos de las tiendas: ubicación sin «todo el tiempo», aviso previo y política de privacidad ([ADR 0078](adr/0078-ubicacion-sin-permiso-permanente-y-privacidad.md)). Faltan los datos del responsable, la revisión legal, los formularios ([borrador](datos-para-las-tiendas.md)) y probar en teléfonos.
- ✅ Métricas de repartidores y señales de confianza (datos de contacto en el chat, clientes frecuentes que dejaron de pedir, promos desde varias cuentas, contracargos y rechazos repetidos) ([ADR 0076](adr/0076-mediciones-de-repartidores-y-senales-de-confianza.md)).
- ✅ El comercio ve el teléfono del cliente solo con su cadete; el chat guarda qué tipo de dato se tapó; la bienvenida y los cupones cuentan por teléfono ([ADR 0077](adr/0077-telefono-verificado-y-contacto-del-comercio.md)).
- ⬜ Entrar con el celular y un código por WhatsApp o SMS: el código está; falta configurar Twilio, el sender de WhatsApp y Supabase ([ADR 0077](adr/0077-telefono-verificado-y-contacto-del-comercio.md)).
- 🟡 Carga del menú desde una foto de la carta con GPT-6 Luna ([ADR 0075](adr/0075-carga-del-menu-desde-la-carta-con-ia.md)): el código está, apagado sin `OPENAI_API_KEY`. Falta la prueba con 20 cartas reales (`npm run menu:eval`) antes de activarlo.
- ⬜ Operación: monitoreo, backups probados, soporte → puerta **G4** (5–10 comercios piloto).

## Próximos pasos sugeridos (en orden)

1. ✅ ~~Versionar el proyecto en git~~ — en `github.com/IWeppler/pedilo`, rama `main`.
2. **Probar la app del cliente en Expo Go** y anotar lo que falle en el celular.
3. 🟡 **UI de la app del cliente:** rediseño hecho (naranja de marca, íconos `expo-symbols`, pestañas Inicio/Pedidos/Carrito, home con destacados y rubros, menú con portada y pestañas por sección, modal de producto, checkout, seguimiento con línea de tiempo, ciudad por GPS con `expo-location`). Falta: probarlo en Expo Go, tipografía e ícono de la app, fotos reales.
4. **Fotos:** ADR de storage y subida de imágenes de productos/logos.
5. 🟡 **Supabase Auth:** login de comercio/admin hecho (falta prueba con email real). Cuenta del cliente hecha ([ADR 0026](adr/0026-cuenta-del-cliente-google-apple.md)); falta activar Google y Apple.
6. 🟡 **Avisos al comercio:** alarma, notificación, Web Push y vencimientos hechos. Sigue: prueba en campo con comercios reales → G3.
7. **CI.**
8. **Prueba real de Mercado Pago** con túnel https → G1.

## Pendientes anotados

- ⏸️ **Dominio propio** (en espera, todavía no se compra). Lo necesitan los emails: verificar en Resend un subdominio de envío (p. ej. `avisos.<dominio>`), cargar `RESEND_API_KEY` y `EMAIL_FROM` en Fly y poner Resend como SMTP de Supabase. También sirve para la API y los paneles (`api.<dominio>`, `comercios.<dominio>`). Hasta entonces, los emails al cliente quedan omitidos (SKIPPED) y Supabase sigue con Gmail.
- Backlog de producto (planilla «Pedilo — Backlog de épicas y tareas», hoja Decisiones), revisado el 2026-11-28. Se queda lo que hace el código en calificaciones (ADR 0031), login (ADR 0026), repartidores (ADR 0014/0025), liquidación semanal (ADR 0013) y reclamos (ADR 0019). Hay que hacer el **chat por pedido**. La aceptación sigue **manual**, pero el cliente ve «Pedido confirmado» desde que el pedido llega al comercio. ~~Comisión plana del 3%~~ ([ADR 0033](adr/0033-comision-plana-3.md)): desde el 2026-12-10, **$300 por pedido al cliente y $25.000 por mes al comercio** ([ADR 0066](adr/0066-tarifa-de-servicio-y-cuota-mensual.md)). **Varias direcciones** por cliente: Casa, Trabajo y otras, con «¿Desde dónde pedís?» y aviso por GPS ([ADR 0034](adr/0034-direcciones-del-cliente.md)). Sigue pendiente el **chat por pedido**.

## Detalles menores anotados

- Texto desactualizado en el inicio del comercio: «La carga del catálogo llega en el próximo paso» (el catálogo ya existe).
- Un comercio con varias sucursales muestra solo la primera en la app del cliente.
- En la versión web de la app, el seguimiento del pedido no se refresca con la pestaña oculta (en el celular sí, con la app abierta).
