# 0077 — Entrar con el celular y teléfono del cliente para el comercio

- **Estado:** Aceptada (el ingreso con el celular necesita la configuración de abajo para funcionar)
- **Fecha:** 2026-12-14
- **Relacionadas:** ADR 0026 (cuentas de cliente), ADR 0058 (chat), ADR 0047 (promos de Pedilo), ADR 0072 (código por email), ADR 0076 (señales de confianza)

## Contexto

El ADR 0076 dejó tres puntos abiertos:

1. El comercio ve el teléfono del cliente en el panel y en el ticket. El chat tapa los números, pero con el teléfono a la vista el comercio puede llamar y arreglar el pedido por fuera.
2. El chat guarda solo el texto ya tapado. No se sabe qué intentó pasar cada persona.
3. El teléfono de la cuenta no se verifica. Con otro mail se repite la bienvenida o un cupón de un uso.

En Tostado mucha gente no usa Gmail ni quiere crear una cuenta con mail. El celular lo tienen todos, y casi todos usan WhatsApp.

## Decisión

### 1. Teléfono del cliente para el comercio

El comercio ve el teléfono del cliente (y el de quien recibe) **solo en un pedido con envío, en curso, sin repartidor de Pedilo**: lo lleva su propio cadete y lo necesita para llegar.

- En retiros, en pedidos terminados y cuando pidió un repartidor de Pedilo, el teléfono llega como `null` y el panel muestra solo el nombre. Para hablar con el cliente está el chat.
- El reparto que ve el comercio tampoco trae el teléfono de quien recibe. El repartidor lo sigue viendo en su app mientras dura el envío.
- El admin sigue viendo los teléfonos en el reporte de Confianza.

### 2. Qué se tapó en el chat

El chat **sigue sin guardar el texto original**: guardarlo sería guardar el dato que se quiere evitar que circule. Cada mensaje guarda **qué tipo de dato se tapó**: teléfono, mail, link o usuario de redes (`order_messages.hidden_kinds`). El reporte de Confianza muestra por persona «3 teléfonos, 1 link». Los mensajes anteriores a este cambio no tienen el tipo.

### 3. Promos contadas por teléfono

La bienvenida y las promos con límite por cliente (cupones de un uso, ofertas con límite) cuentan los pedidos de la cuenta **y** los pedidos hechos con el mismo teléfono, comparando los últimos 10 dígitos. «3491 555-123» y «+54 9 3491 555123» son el mismo número.

Esto vale desde ya con el teléfono que declara el cliente. Con el ingreso por celular el número queda verificado y cuesta mucho más esquivarlo.

### 4. Entrar con el celular

La forma principal de entrar a la app es con el celular. El cliente escribe su número, le llega un código de 6 dígitos por WhatsApp y lo escribe en la app. Si no le llega por WhatsApp, lo pide por SMS. Si no tenía cuenta, se crea sola.

- Usa el proveedor de teléfono de **Supabase Auth** con **Twilio Verify**, el único que manda por WhatsApp. En la app: `signInWithOtp({ phone, options: { channel: "whatsapp" | "sms" } })` y `verifyOtp({ phone, token, type: "sms" })`.
- El número se pide con característica, sin 0 y sin 15, y se manda como `+549` + 10 dígitos (`toArgentineMobile`, en `packages/domain`).
- Google, Apple y el email siguen, más abajo, «o con otra cuenta».
- En el registro el teléfono viene cargado con el número verificado.
- La API ya recibe el número verificado en el token (`phone`) y lo guarda en `users.phone`.

**Costo** (no es lo que decide, pero conviene saberlo). Twilio Verify cobra US$ 0,05 por cada verificación completada, más el mensaje: la plantilla de autenticación de WhatsApp que cobra Meta para Argentina o el SMS a Argentina. Los intentos que no se completan no pagan los US$ 0,05, pero el mensaje sí. Los valores para Argentina se confirman en la calculadora de Twilio antes de lanzar.

### Para más adelante

- **Exigir el celular verificado para las promos de Pedilo** a quien entró con Google, Apple o email. No se activa hasta que el ingreso por celular funcione en producción. Si no, nadie podría usar la bienvenida.
- **Repartidor propio con la app** (memoria del proyecto): cuando el cadete del comercio use la app, el teléfono le llega a él y el comercio deja de verlo también en esos envíos.

> **Actualización 2026-12-15:** el ingreso con el celular queda dado de baja por ahora. El código sigue y vuelve con `EXPO_PUBLIC_PHONE_SIGN_IN=true` en el build, después de esta configuración. El teléfono se sigue pidiendo en el registro, sin verificar.

## Configuración paso a paso

Estos pasos los hace Ignacio, porque necesitan cuentas, verificación de Meta y secretos. Hasta que estén hechos, «Mandarme el código» responde con un error y se puede entrar con Google, Apple o el email.

### A. Twilio

1. Crear la cuenta en twilio.com y pasarla de prueba a paga (la cuenta de prueba solo manda a números verificados a mano).
2. En la consola: **Verify → Services → Create new**. Nombre «Voyya», código de 6 dígitos. Anotar el **Service SID** (empieza con `VA`).
3. En el servicio, **Channels**: activar **SMS** y **WhatsApp**.
4. Anotar el **Account SID** (`AC…`) y el **Auth Token** de la página principal de la consola.

### B. WhatsApp (lo que más tarda)

1. Tener una cuenta de **Meta Business** (business.facebook.com) a nombre del negocio y **verificar el negocio** en el Centro de seguridad: CUIT, constancia y dominio o web. Puede tardar días.
2. Un número para WhatsApp de Voyya que **no** esté usado en la app de WhatsApp común (o borrarlo de ahí primero). Puede ser un número nuevo de Twilio o una línea propia.
3. En Twilio: **Messaging → Senders → WhatsApp senders → Create new sender**. Seguir el registro integrado (Embedded Signup): conecta la cuenta de Meta Business, crea la cuenta de WhatsApp Business y verifica el número con un código.
4. Poner el nombre visible «Voyya» y esperar que Meta lo apruebe.
5. En el servicio de Verify (paso A.2), en **WhatsApp**, elegir ese sender. Verify usa la plantilla de autenticación de Twilio («Tu código de Voyya es…»); no hace falta pedir una propia.

### C. Supabase

1. En el proyecto de Supabase: **Authentication → Sign In / Providers → Phone**: activar.
2. Proveedor: **Twilio Verify**. Cargar Account SID, Auth Token y Verify Service SID.
3. Dejar activado «Enable phone signup» para que se cree la cuenta sola.
4. En **Authentication → Rate Limits**, revisar el límite de SMS/OTP por hora. El de fábrica es bajo para producción.

### D. Probar

1. En la app, entrar con un celular real: tiene que llegar el código por WhatsApp.
2. Tocar «No me llegó: mandarlo por SMS» y comprobar que llega el SMS.
3. En el registro, el teléfono tiene que venir cargado.

No hace falta tocar Fly ni la API: la API ya acepta el token con el teléfono.

## Consecuencias

- El comercio que no tiene cadete propio deja de ver teléfonos: todo pasa por el chat, que queda medido.
- Las pruebas de la API usan un teléfono distinto por cliente donde importa, como pasa en la realidad.
- Se suma un costo por ingreso (WhatsApp o SMS) y una dependencia más (Twilio y la aprobación de Meta).
