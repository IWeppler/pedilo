# Analítica: cláusula para la política de privacidad

**Estado:** redacción técnica terminada; pendiente de revisión legal e incorporación a la política pública.
**Fecha:** 2026-12-07.
**Alcance:** apartado de analítica de PostHog. No reemplaza la política completa de Pedilo.

## Texto para incorporar

### Analítica de uso y funcionamiento

Pedilo utiliza PostHog para entender cómo se usan sus aplicaciones de clientes, repartidores y comercios, detectar dificultades y mejorar su funcionamiento.

Registramos acciones como abrir la aplicación, visitar pantallas, agregar productos al carrito, iniciar y completar pedidos, gestionar pedidos del comercio o aceptar y realizar repartos. Según la acción, estos registros incluyen fechas, duraciones, ciudad seleccionada, modalidad de entrega, montos, estados e identificadores técnicos de cuenta, comercio, producto, pedido o reparto. También pueden incluir información técnica de la aplicación y del dispositivo, como la plataforma y su versión.

Los identificadores permiten relacionar acciones de una misma cuenta. Por ese motivo, no describimos estos datos como anónimos, aunque no enviemos directamente el nombre de la persona.

Esta integración de PostHog no incluye nombres, correos electrónicos, teléfonos, direcciones de entrega, mensajes de chat, PIN de entrega ni coordenadas GPS. Tiene desactivadas la grabación de sesiones y la captura automática de toques. También obtenemos métricas técnicas agregadas de rendimiento y errores de la API, sin asociarlas con una cuenta.

Podés desactivar **Compartir datos de uso** desde:

- **Clientes:** la pestaña Cuenta.
- **Repartidores:** la pestaña Perfil.
- **Comercios:** el menú de cuenta del panel.

La preferencia se guarda por cuenta y por aplicación. Al desactivarla dejamos de registrar nuevos eventos de uso asociados a esa cuenta en esa aplicación. En clientes, la API también deja de registrar los nuevos eventos analíticos de sus pedidos. Esta opción no modifica el tratamiento de los datos necesarios para operar pedidos, pagos o repartos ni elimina automáticamente la información analítica que ya se hubiera enviado. Las métricas técnicas agregadas que no se asocian con una cuenta se mantienen separadas de los eventos de uso.

PostHog presta el servicio de analítica y el proyecto de Pedilo está configurado en su región de Estados Unidos.

## Pendientes de revisión legal y publicación

La cláusula describe la implementación actual. Antes de incorporarla a la política pública, completar y revisar:

- La identidad del responsable y el contacto para consultas y solicitudes sobre datos personales.
- La base aplicable al tratamiento, la información que debe mostrarse y el mecanismo de consentimiento o preferencias que corresponda. La implementación actual activa el envío para las cuentas que no lo hayan desactivado, una vez que se verifica su preferencia.
- Los plazos efectivos de conservación, eliminación y atención de solicitudes sobre información ya enviada a PostHog.
- Las condiciones contractuales y de tratamiento del proveedor y las transferencias internacionales correspondientes a la región configurada.
- La coherencia con el resto de la política: tratamiento operativo de pedidos, pagos y reparto, y monitoreo con Sentry. Las exclusiones de grabación indicadas en esta cláusula corresponden a PostHog; no describen otras herramientas.
- El destino público de la política y sus enlaces en las aplicaciones. La política está en `/privacidad` del panel de comercios ([ADR 0078](adr/0078-ubicacion-sin-permiso-permanente-y-privacidad.md)) y responde 404 hasta cargar los datos del responsable.

No se fijan plazos, contactos ni condiciones jurídicas que todavía no hayan sido definidos. La revisión legal y la publicación permanecen pendientes; no bloquean la entrega de este texto para revisión.

## Referencias técnicas

- [Implementación y decisiones de PostHog](adr/0062-analitica-de-producto.md).
- [Revisión jurídica antes del piloto pago](SPEC.md#112-reclamos-soporte-de-primer-nivel).
- [Controles de privacidad de PostHog](https://posthog.com/docs/product-analytics/privacy).
