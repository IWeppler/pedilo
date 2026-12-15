# ADR 0078: Ubicación del repartidor sin «todo el tiempo» y política de privacidad pública

**Estado:** Aceptada · **Fecha:** 2026-12-15 · Reemplaza la parte de permisos del [ADR 0022](0022-seguimiento-en-vivo.md)

## Contexto

Antes de subir las apps a las tiendas se revisaron los requisitos de Google y Apple. Había dos problemas:

1. La app del repartidor pedía la ubicación «todo el tiempo» (`ACCESS_BACKGROUND_LOCATION`). Google lo acepta solo con una declaración y un aviso previo claro, y es un motivo común de rechazo.
2. No existía una política de privacidad pública. Las dos tiendas la piden en la ficha y dentro de la app.
3. El repartidor se registraba en la app, pero para borrar su cuenta tenía que escribir a soporte. Apple exige poder hacerlo desde la app (5.1.1(v)).

## Opciones consideradas

- **Seguir con «todo el tiempo» y sumar la declaración** vs **permiso «mientras se usa la app» con un servicio visible**. Se elige el servicio visible. El envío siempre empieza con el repartidor usando la app, y Android y iOS dejan seguir con la pantalla apagada si la ubicación arrancó con la app abierta. Se pide menos permiso para el mismo uso.
- **Política en un documento externo** vs **página en el panel de comercios**. Página propia: queda versionada junto al código que describe.

## Decisión

- **Permiso:** la app del repartidor pide solo «mientras se usa la app». `isAndroidBackgroundLocationEnabled` queda en `false` y ninguna librería instalada declara `ACCESS_BACKGROUND_LOCATION`, así que no llega al manifiesto.
- **Pantalla apagada:** la tarea de `expo-location` arranca con la app abierta. En Android muestra la notificación fija «Envío en curso»; en iOS, el indicador de ubicación. Se apaga igual que antes.
- **Aviso previo:** la app ya no abre el cartel del sistema sola. «En curso» explica qué se usa, para qué y que sigue en segundo plano. El cartel aparece al tocar «Continuar».
- **Regla:** `courierLocationStep` en `packages/domain`, con tests.
- **Política de privacidad:** `/privacidad` en el panel de comercios, pública. El responsable, el email y el domicilio salen de `PRIVACY_CONTROLLER_NAME`, `PRIVACY_CONTACT_EMAIL` y `PRIVACY_CONTROLLER_ADDRESS`. Si falta uno, la página responde 404: no se publica a medias.
- **Borrar la cuenta del repartidor:** `DELETE /v1/courier/me`, desde Perfil o desde el registro. Reemplaza lo que decía el [ADR 0036](0036-eliminar-cuenta-del-cliente.md) para repartidores.
  - Se borran el usuario, la ubicación, los avisos, los chats del reparto y los comentarios de sus calificaciones. Si con esa cuenta también compra, se borra igual que en la app de clientes.
  - El perfil queda como «Repartidor eliminado», sin usuario ni teléfono (`courier_profiles.user_id` pasa a aceptar null, migración 0069). Los envíos y las cuentas con los comercios no cambian.
  - No se puede con un envío en curso ni si le debe efectivo a un comercio. Si el comercio le debe a él, sí: la app le avisa que cobre antes.
- **iPhone:** identificadores `ar.voyya.customer` (antes `ar.pedilo.customer`) y `ar.voyya.courier`, iguales a los de Android, manifiesto de privacidad en las dos apps y `usesNonExemptEncryption: false` (solo usan HTTPS).
- **Links en las apps:** con `EXPO_PUBLIC_PRIVACY_POLICY_URL` (en `eas.json`; cuando haya dominio propio se cambia ahí y la URL vieja tiene que redirigir), en el ingreso y en Cuenta (clientes), y en el registro y en Perfil (repartidores).
- **Android:** sin copia de seguridad automática (`allowBackup: false`) y sin el permiso de dibujar sobre otras apps.

## Consecuencias

- Si el envío se asigna con la app en segundo plano, el seguimiento empieza cuando el repartidor la abre.
- Si Android cierra la app del todo, puede dejar de compartir hasta que la vuelva a abrir.
- Google pide declarar en Play Console el servicio en primer plano de tipo ubicación, con un video del uso.
- Hacen falta builds nuevos: los permisos no cambian con una actualización OTA.
- **Falta probar en teléfonos reales** (puerta G2): pantalla apagada, ahorro de batería y app cerrada, en Android y iPhone.
- **Falta la revisión legal** de la política y cargar los datos del responsable.
- Las respuestas para los formularios están en [datos-para-las-tiendas.md](../datos-para-las-tiendas.md).
