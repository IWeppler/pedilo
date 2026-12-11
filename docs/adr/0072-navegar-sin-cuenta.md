# 0072 — Navegar sin cuenta; la cuenta se pide al confirmar el pedido

- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Reemplaza en parte:** ADR 0026 («sin cuenta no se entra a la app»). El resto del ADR 0026 sigue: cuenta con Google, Apple o email; nombre y teléfono; pedidos de la cuenta en todos los celulares.

## Contexto
- Hasta ahora, lo primero que veía el cliente era el ingreso, y después un registro con nombre, teléfono y dirección. Recién ahí veía los comercios.
- Pedir la cuenta antes de mostrar qué hay hace que mucha gente se vaya sin mirar. Pedidos Ya y Rappi dejan navegar y piden la cuenta al pagar.
- La confirmación del email con un link obligaba a salir de la app, abrir el correo y volver. Desde otro dispositivo el link no servía.

## Decisión
- **Navegación abierta.** Sin cuenta se ven las ciudades, los comercios, los productos y el carrito, y se elige la dirección.
- **La cuenta se pide para:**
  - confirmar el pedido;
  - guardar un favorito;
  - ver los pedidos de la cuenta.
- **Ingreso y registro como hojas.** Se abren sobre la pantalla donde está el cliente y, al terminar, se cierran y vuelven ahí. El carrito queda como estaba.
  - Si entra por primera vez, se abre el registro.
  - El registro pide solo nombre y teléfono.
- **Dirección sin cuenta.** Las direcciones que carga un invitado se guardan en el celular. Al registrarse pasan a la cuenta, y la elegida sigue elegida. Una Casa o un Trabajo que la cuenta ya tenía no se duplican.
- **Código por email.** El ingreso con email manda un código de un solo uso (`signInWithOtp` y `verifyOtp`), que el cliente escribe en la app.
  - El mismo código sirve para entrar y para crear la cuenta.
  - El email queda verificado al escribir el código.
  - Las cuentas que ya tienen contraseña la pueden seguir usando («Tengo contraseña»).
- **Autocompletado de direcciones sin sesión.** `/v1/places/*` ya no pide sesión, porque el invitado también carga su dirección. Lo cuidan el límite por IP y la caché de 10 minutos. El proveedor es Photon, que no tiene costo por consulta.
- **Siguen con cuenta:** el chat, «Tus datos», los avisos, los favoritos y eliminar la cuenta. La API no cambia para pedir: `POST /v1/public/orders` sigue respondiendo 401 sin sesión y 403 `PROFILE_REQUIRED` sin registro.

## Consecuencias
- **Supabase.** La plantilla del email de «Magic Link» tiene que mostrar el código (`{{ .Token }}`); si no, llega solo el link. Conviene también la de «Confirm signup», para quien cree la cuenta por ese camino.
- **Analítica.** La analítica identifica a la persona solo al quedar registrada, como antes. Antes de eso, su uso queda anónimo.
- **Build nuevo.** La app necesita un build nuevo. La API también cambia (`places`), así que hace falta un deploy.
