# ADR 0078: Ubicación del repartidor sin «todo el tiempo» y política de privacidad pública

**Estado:** Aceptada · **Fecha:** 2026-12-15 · Reemplaza la parte de permisos del [ADR 0022](0022-seguimiento-en-vivo.md)

## Contexto

Antes de subir las apps a las tiendas se revisaron los requisitos de Google y Apple. Había dos problemas:

1. La app del repartidor pedía la ubicación «todo el tiempo» (`ACCESS_BACKGROUND_LOCATION`). Google lo acepta solo con una declaración y un aviso previo claro, y es un motivo común de rechazo.
2. No existía una política de privacidad pública. Las dos tiendas la piden en la ficha y dentro de la app.

## Opciones consideradas

- **Seguir con «todo el tiempo» y sumar la declaración** vs **permiso «mientras se usa la app» con un servicio visible**. Se elige el servicio visible. El envío siempre empieza con el repartidor usando la app, y Android y iOS dejan seguir con la pantalla apagada si la ubicación arrancó con la app abierta. Se pide menos permiso para el mismo uso.
- **Política en un documento externo** vs **página en el panel de comercios**. Página propia: queda versionada junto al código que describe.

## Decisión

- **Permiso:** la app del repartidor pide solo «mientras se usa la app». `isAndroidBackgroundLocationEnabled` queda en `false` y ninguna librería instalada declara `ACCESS_BACKGROUND_LOCATION`, así que no llega al manifiesto.
- **Pantalla apagada:** la tarea de `expo-location` arranca con la app abierta. En Android muestra la notificación fija «Envío en curso»; en iOS, el indicador de ubicación. Se apaga igual que antes.
- **Aviso previo:** la app ya no abre el cartel del sistema sola. «En curso» explica qué se usa, para qué y que sigue en segundo plano. El cartel aparece al tocar «Continuar».
- **Regla:** `courierLocationStep` en `packages/domain`, con tests.
- **Política de privacidad:** `/privacidad` en el panel de comercios, pública. El responsable, el email y el domicilio salen de `PRIVACY_CONTROLLER_NAME`, `PRIVACY_CONTACT_EMAIL` y `PRIVACY_CONTROLLER_ADDRESS`. Si falta uno, la página responde 404: no se publica a medias.
- **Links en las apps:** con `EXPO_PUBLIC_PRIVACY_POLICY_URL`, en el ingreso y en Cuenta (clientes), y en el registro y en Perfil (repartidores). El repartidor también ve «Eliminar mi cuenta», que abre las instrucciones.
- **Android:** sin copia de seguridad automática (`allowBackup: false`) y sin el permiso de dibujar sobre otras apps.

## Consecuencias

- Si el envío se asigna con la app en segundo plano, el seguimiento empieza cuando el repartidor la abre.
- Si Android cierra la app del todo, puede dejar de compartir hasta que la vuelva a abrir.
- Google pide declarar en Play Console el servicio en primer plano de tipo ubicación, con un video del uso.
- Hacen falta builds nuevos: los permisos no cambian con una actualización OTA.
- **Falta probar en teléfonos reales** (puerta G2): pantalla apagada, ahorro de batería y app cerrada, en Android y iPhone.
- **Falta la revisión legal** de la política y cargar los datos del responsable.
- Las respuestas para los formularios están en [datos-para-las-tiendas.md](../datos-para-las-tiendas.md).
