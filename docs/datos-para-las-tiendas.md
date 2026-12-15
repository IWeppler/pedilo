# Datos para los formularios de las tiendas

Borrador para «Seguridad de los datos» (Google Play) y «Privacidad de la app» (App Store). Sale de lo que hace el código al 2026-12-15. Revisarlo antes de enviarlo y cada vez que cambie qué se guarda.

Respuestas generales, para las dos apps:

- **¿Se recopilan datos?** Sí.
- **¿Se cifran en tránsito?** Sí, en producción todo va por HTTPS.
- **¿Se usan para publicidad o para seguir a la persona en otras apps?** No.
- **¿Se puede pedir el borrado?** Sí, en las dos apps. Dirección web: `/privacidad#eliminar-cuenta`.
- **Política de privacidad:** `/privacidad` del panel de comercios.

## Voyya (clientes)

| Dato | Para qué | ¿Obligatorio? |
| --- | --- | --- |
| Nombre, teléfono, email, id de usuario | Cuenta y pedidos | Sí, para pedir |
| Dirección de entrega | Entregar el pedido | Sí, con envío |
| Ubicación aproximada y precisa (app abierta) | Encontrar la ciudad y marcar la dirección | No |
| Historial de compras | Pedidos y reclamos | Sí |
| Mensajes del chat | Coordinar el pedido | No |
| Fotos (reclamos, comprobantes) | Resolver reclamos y confirmar transferencias | No |
| Interacciones con la app | Analítica (PostHog) | No: se desactiva en Cuenta |
| Errores y rendimiento | Corregir fallas (Sentry) | Sí |
| Id del dispositivo para push | Avisos | No |

La tarjeta la carga la persona en Mercado Pago. Voyya no guarda el número ni el código.

## Voyya Repartidor

| Dato | Para qué | ¿Obligatorio? |
| --- | --- | --- |
| Nombre, teléfono, email, id de usuario | Cuenta y asignación de envíos | Sí |
| Ubicación precisa, durante un envío y también con la pantalla apagada | Que el comercio y el cliente sigan el pedido | No, pero sin ella no hay seguimiento |
| Mensajes del chat | Coordinar la entrega | No |
| Interacciones con la app | Analítica (PostHog) | No: se desactiva en Perfil |
| Errores y rendimiento | Corregir fallas (Sentry) | Sí |
| Id del dispositivo para push | Ofertas y avisos | No |

### Servicio en primer plano (Play Console)

- **Tipo:** ubicación.
- **Texto sugerido:** «Mientras el repartidor tiene un envío en curso, la app comparte su ubicación con el comercio y con el cliente para que sigan el pedido. Empieza con la app abierta, muestra una notificación fija y termina cuando se completa el envío. Si se interrumpe, el cliente deja de ver por dónde viene su pedido».
- **Video:** aceptar un envío, leer el aviso, tocar «Continuar», dar el permiso, apagar la pantalla, mostrar la notificación y terminar el envío.

## Antes de enviar

- [ ] Cargar el responsable, el email y el domicilio, y volver a desplegar el panel.
- [ ] Revisión legal de la política, incluidos los plazos de conservación y la [analítica](privacidad-analitica.md).
- [ ] Cargar `EXPO_PUBLIC_PRIVACY_POLICY_URL` en EAS para las dos apps y hacer builds nuevos.
- [ ] Probar el seguimiento con la pantalla apagada en Android y iPhone.
- [ ] Reemplazar el ícono y la pantalla de inicio de Voyya Repartidor: hoy son los de muestra de Expo.
- [ ] Definir el identificador de iPhone de clientes antes del primer envío a Apple: hoy es `ar.pedilo.customer` y en Android es `ar.voyya.customer`. Después no se puede cambiar.
- [ ] Preparar una cuenta de prueba para los revisores.
- [ ] Si la cuenta de Google Play es personal y nueva, cumplir la prueba cerrada con 12 personas durante 14 días.
