# Decisiones de arquitectura (ADR)

Cada decisión técnica relevante queda registrada acá: qué se decidió, por qué y qué consecuencias tiene. Una ADR aceptada no se edita para cambiarla: se escribe una nueva que la reemplace y se marca la anterior como «Reemplazada por NNNN».

| # | Decisión | Estado |
|---|---|---|
| [0001](0001-monorepo-npm-workspaces.md) | Monorepo con npm workspaces | Aceptada |
| [0002](0002-api-fastify.md) | Fastify para `services/api` | Aceptada |
| [0003](0003-postgres-drizzle.md) | PostgreSQL + Drizzle ORM | Aceptada |
| [0004](0004-auth-supabase.md) | Autenticación con Supabase Auth, roles en nuestra base | Aceptada |
| [0005](0005-convenciones-api.md) | Convenciones de la API (versionado, errores, IDs, contrato) | Aceptada |
| [0006](0006-catalogo-por-comercio.md) | Catálogo por comercio, precio único; variantes con precio propio | Aceptada |
| [0007](0007-pedidos-invitado-sin-dinero.md) | Primeros pedidos: invitado con token de seguimiento, solo efectivo | Reemplazada en parte por 0026 |
| [0008](0008-avisos-comercio-y-vencimientos.md) | Avisos al comercio y vencimiento de pedidos (primera etapa) | Aceptada |
| [0009](0009-web-push-y-outbox.md) | Web Push al comercio con outbox durable | Aceptada |
| [0010](0010-limites-anti-abuso-pedidos.md) | Límites anti-abuso para pedidos anónimos | Aceptada |
| [0011](0011-pedidos-programados-y-transferencia.md) | Pedidos programados y pago por transferencia | Aceptada |
| [0012](0012-planes-comisiones-y-ledger.md) | Planes, comisiones y ledger | Aceptada |
| [0013](0013-liquidacion-semanal.md) | Liquidación semanal de comisiones | Aceptada |
| [0014](0014-reparto-desacoplado-y-ofertas.md) | Reparto desacoplado y ofertas con aceptación atómica | Aceptada |
| [0015](0015-app-repartidor.md) | App del repartidor | Aceptada |
| [0016](0016-pin-de-entrega-y-cuenta-con-repartidores.md) | PIN de entrega y cuenta comercio ↔ repartidor | Aceptada |
| [0017](0017-fotos-y-almacenamiento.md) | Fotos y almacenamiento de imágenes | Aceptada |
| [0018](0018-cierres-excepcionales.md) | Cierres excepcionales (feriados y vacaciones) | Aceptada |
| [0019](0019-reclamos.md) | Reclamos | Aceptada |
| [0020](0020-avisos-y-metricas-de-reclamos.md) | Avisos y métricas de reclamos | Aceptada |
| [0021](0021-mercado-pago-split.md) | Pagos con tarjeta: Mercado Pago Split 1:1 | Aceptada |
| [0022](0022-seguimiento-en-vivo.md) | Seguimiento en vivo del repartidor | Aceptada |
| [0023](0023-punto-exacto-de-entrega.md) | Punto exacto de entrega | Aceptada |
| [0024](0024-hosting.md) | Hosting de la API y los paneles | Aceptada |
| [0025](0025-push-de-ofertas-al-repartidor.md) | Push de ofertas al repartidor | Aceptada |
| [0026](0026-cuenta-del-cliente-google-apple.md) | Cuenta del cliente (Google, Apple o email y contraseña) | Reemplazada en parte por 0072 |
| [0027](0027-tipos-de-comida.md) | Tipos de comida en el inicio de la app | Reemplazada en parte por 0073 |
| [0028](0028-inicio-de-la-app-del-cliente.md) | Inicio de la app del cliente: platos, volver a pedir y una sola lista | Aceptada |
| [0029](0029-tiempo-estimado-apertura-y-nuevos.md) | Tiempo estimado, próxima apertura y comercios nuevos | Aceptada |
| [0030](0030-promociones-del-comercio.md) | Promociones del comercio: ofertas y cupones | Aceptada |
| [0031](0031-calificaciones-de-comercios.md) | Calificaciones de comercios | Aceptada |
| [0032](0032-emails-al-cliente.md) | Emails al cliente con Resend | Aceptada |
| [0033](0033-comision-plana-3.md) | Comisión plana del 3% | Reemplazada por 0066 |
| [0034](0034-direcciones-del-cliente.md) | Varias direcciones del cliente y «¿Desde dónde pedís?» | Aceptada |
| [0035](0035-carrito-y-perfil-del-comercio.md) | Carrito y perfil del comercio: «Lo más pedido», sugerencias y agregar con el «+» | Aceptada |
| [0036](0036-eliminar-cuenta-del-cliente.md) | Eliminar la cuenta del cliente | Aceptada |
| [0037](0037-reglas-del-checkout-zona-efectivo-mayores.md) | Reglas del checkout: zona por distancia, «¿Con cuánto pagás?» y +18 | Aceptada |
| [0038](0038-control-de-fugas.md) | Control de fugas: tasa de cancelación, pregunta al cliente, patrones y advertencias | Aceptada |
| [0039](0039-corte-lunes-8-y-listas-unificadas.md) | Corte de liquidación el lunes 08:00 y listas del admin sin pestañas | Aceptada |
| [0040](0040-catalogo-en-tabla.md) | Catálogo del comercio en tabla: acciones masivas, precio rápido y duplicar | Aceptada |
| [0041](0041-carga-rapida-e-importacion.md) | Carga rápida del catálogo: código de barras, formulario rápido e importación de planillas | Aceptada |
| [0042](0042-catalogo-maestro.md) | Catálogo maestro: buscar al cargar un producto y foto sugerida que se copia al aceptarla | Aceptada |
| [0043](0043-comprobante-de-transferencia.md) | Comprobante de transferencia opcional del cliente: una captura por pedido, que no marca el pago | Aceptada |
| [0044](0044-calificar-repartidores-y-retiro.md) | Calificar repartidores (cliente y comercio) y el retiro (repartidor), sin saber quién calificó | Aceptada |
| [0045](0045-promos-nxm.md) | Promos N×M (2x1, 3x2): gratis las unidades más baratas de cada grupo | Aceptada |
| [0046](0046-combos.md) | Combos: producto del menú armado con otros, a precio fijo | Aceptada |
| [0047](0047-promos-de-pedilo.md) | Promos pagadas por Pedilo: se suman y se acreditan en la liquidación | Aceptada |
| [0048](0048-banners-con-moderacion.md) | Banners de los comercios con moderación y cobro en la liquidación | Aceptada |
| [0049](0049-tarifa-de-servicio.md) | Tarifa de servicio que paga el cliente en cada pedido | Aceptada |
| [0050](0050-origen-de-los-pedidos.md) | Origen de los pedidos: banners y ofertas de la home | Aceptada |
| [0063](0063-busqueda-tolerante-y-populares-por-ciudad.md) | Búsqueda tolerante a errores y «Lo más pedido» por ciudad | Aceptada |
| [0064](0064-datos-de-quien-recibe.md) | Nombre y teléfono de otra persona que recibe el pedido | Aceptada |
| [0065](0065-categorias-del-inicio-y-promociones.md) | Categorías del inicio administrables y promociones con imagen amplia | Aceptada |
| [0066](0066-tarifa-de-servicio-y-cuota-mensual.md) | Tarifa de servicio al cliente y cuota mensual del comercio | Aceptada |
| [0067](0067-avisos-de-incidencias-del-reparto.md) | Avisos de incidencias del reparto al comercio | Aceptada |
| [0068](0068-pago-del-comercio-y-mora.md) | Pago del comercio con link de Mercado Pago y mora escalonada | Aceptada |
| [0069](0069-autocompletado-de-direcciones.md) | Autocompletado de direcciones (OpenStreetMap; Google comentado) | Aceptada |
| [0070](0070-temas-de-avisos-del-comercio.md) | Qué avisos recibe cada dispositivo del comercio | Aceptada |
| [0071](0071-mercado-pago-para-aparecer-y-pago-en-la-app.md) | Mercado Pago para aparecer en la app y pago sin salir de ella | Aceptada |
| [0072](0072-navegar-sin-cuenta.md) | Navegar sin cuenta; la cuenta se pide al confirmar el pedido | Aceptada |
| [0073](0073-inicio-categorias-y-destacados.md) | Inicio: tipos de local, «Hecho en casa», modo oscuro y destacados | Aceptada |
| [0074](0074-marca-icono-y-entrada.md) | Marca: paleta, ícono y entrada animada | Aceptada |
| [0075](0075-carga-del-menu-desde-la-carta-con-ia.md) | Carga del menú desde una foto de la carta, con IA | Aceptada |
| [0076](0076-mediciones-de-repartidores-y-senales-de-confianza.md) | Mediciones de repartidores y señales de confianza | Aceptada |
| [0077](0077-telefono-verificado-y-contacto-del-comercio.md) | Entrar con el celular y teléfono del cliente para el comercio | Aceptada |
| [0078](0078-ubicacion-sin-permiso-permanente-y-privacidad.md) | Ubicación del repartidor sin «todo el tiempo» y política de privacidad pública | Aceptada |
| [0079](0079-panel-agil-y-cortes-de-conexion.md) | Panel ágil: cambios al instante, cortes de conexión y región São Paulo | Aceptada |
| [0080](0080-tablero-compacto-y-controles-tactiles.md) | Tablero compacto, controles táctiles y menos consultas | Aceptada |
| [0081](0081-ubicacion-del-local-en-un-mapa.md) | Ubicación del local en un mapa | Aceptada |
| [0082](0082-app-de-repartidores-sin-senal.md) | App de repartidores que funciona sin señal | Aceptada |
| [0083](0083-un-envio-por-vez-en-la-app-de-repartidores.md) | Un envío por vez en la app de repartidores | Aceptada |
| [0084](0084-ganancias-y-cuenta-suspendida.md) | Ganancias del repartidor y cuenta suspendida | Aceptada |
| [0085](0085-web-publica-y-formularios-de-interes.md) | Web pública y formularios de interés | Aceptada |
| [0086](0086-pagos-listos-para-la-prueba-real.md) | Pagos listos para la prueba real | Aceptada |
| [0087](0087-etapas-campanas-e-informe-para-patrocinadores.md) | Etapas, campañas e informe para patrocinadores | Reemplazada en parte por 0090 |
| [0088](0088-plan-de-inversion-en-el-informe.md) | Plan de inversión en el informe privado | Aceptada |
| [0089](0089-cuestionarios-de-clientes-y-comercios.md) | Cuestionarios de clientes y comercios | Aceptada |
| [0090](0090-resultados-y-etapas-en-el-admin.md) | Resultados y etapas en el admin | Aceptada |
| [0091](0091-una-sola-lista-de-comercios.md) | Una sola lista de comercios | Aceptada |
| [0092](0092-contactos-y-uso.md) | Contactos mide cuántos hay y cuántos usan Voyya | Aceptada |
| [0093](0093-un-solo-modulo-de-etapas.md) | Un solo módulo de Etapas, con Validación y decisiones | Aceptada |
| [0094](0094-consultas-de-la-api.md) | Consultas de la API medidas a escala | Aceptada |
| [0095](0095-muchos-usuarios-a-la-vez.md) | Muchos usuarios a la vez y fotos livianas | Aceptada |
| [0096](0096-permisos-probados-ruta-por-ruta.md) | Permisos probados ruta por ruta | Aceptada |
| [0097](0097-antes-de-sumar-maquinas.md) | Qué revisar antes de sumar máquinas | Aceptada |
| [0099](0099-un-solo-boton-de-avisos.md) | Un solo botón de avisos en el panel del comercio | Aceptada |
| [0100](0100-deuda-minima-para-la-mora.md) | La mora empieza con $10.000 pendientes | Aceptada |
| [0101](0101-poner-el-comercio-en-marcha.md) | Poner el comercio en marcha y elegir quién reparte | Aceptada |
| [0102](0102-buscar-pedidos-desde-el-panel.md) | Buscar pedidos (y todo lo demás) desde el panel de admin | Aceptada |
| [0103](0103-imagen-propia-en-las-ofertas.md) | Imagen propia en las ofertas del inicio | Aceptada |
| [0104](0104-campanas-y-momentos-del-inicio.md) | Campañas y momentos del día en el inicio | Aceptada |

Pendientes (SPEC §17): realtime (SSE).

## Plantilla

```markdown
# NNNN — Título

- **Estado:** Propuesta | Aceptada | Reemplazada por NNNN
- **Fecha:** AAAA-MM-DD

## Contexto
Qué problema hay y qué restricciones aplican.

## Opciones consideradas
- Opción A — pros / contras
- Opción B — pros / contras

## Decisión
Qué se eligió.

## Consecuencias
Qué se gana, qué se pierde y qué hay que hacer a partir de ahora.
```
