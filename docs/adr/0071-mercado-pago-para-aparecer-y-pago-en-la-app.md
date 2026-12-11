# 0071 — Mercado Pago para aparecer en la app y pago sin salir de ella

- **Estado:** Aceptada
- **Fecha:** 2026-12-11

## Contexto
- La app ofrecía primero el efectivo. La tarjeta aparecía solo si el comercio había conectado Mercado Pago (ADR 0021), y ninguno lo tenía.
- El formulario de pago se abría en el navegador del celular: se sentía como salir de la app.
- Queremos que pagar con tarjeta sea lo normal, sin obligar a cobrar solo online: el efectivo y la transferencia siguen siendo opciones del comercio.

## Decisión
- **Requisito para aparecer**, que el admin activa en «Comercios» (`merchant_listing_settings.require_card_payment`). Activado, un comercio aprobado sin Mercado Pago conectado no aparece en la app: ni en la lista, ni su página, ni como favorito, ni recibe pedidos.
  - Por defecto no se exige. Así el deploy no esconde a nadie y se activa cuando los comercios del piloto conectaron su cuenta.
  - El admin puede hacer una excepción por comercio (`merchants.card_payment_exempt`), por ejemplo mientras tramita su cuenta.
  - La regla vive en un solo lugar (`merchantListedCondition`), junto con la pausa por mora (ADR 0068).
  - El comercio aprobado sin Mercado Pago ve en «Mi comercio» que tiene que conectarlo para aparecer.
- **«¿Cómo querés pagar?» en el checkout:** tarjetas grandes que se deslizan, con «Tarjeta o Mercado Pago» primero y elegida por defecto. Después van efectivo y transferencia, si el comercio los acepta. Con tarjeta, el botón final dice «Pagar».
- **Pago dentro de la app:** la misma página de la API (Card Payment Brick) se abre en una pantalla de la app con un WebView, en vez del navegador.
  - La vuelta a `pedilo://order/{id}` cierra la pantalla. Los enlaces a la app de Mercado Pago se abren afuera.
  - En la web se sigue abriendo en una ventana aparte.
- **Sigue igual:** el cobro es split 1:1 con el token del comercio (ADR 0021).
- **Queda para decidir:** guardar la tarjeta del cliente. Con split, una tarjeta guardada pertenece a la cuenta que la guardó, así que serviría por comercio y no en toda la app. Guardarla una sola vez requiere cobrar con la cuenta de Pedilo y liquidar a los comercios, y eso hay que verlo con el contador.

## Consecuencias
- Migración `0063`: tabla `merchant_listing_settings` y columna `merchants.card_payment_exempt`.
- Con el requisito activo, los comercios de la demo en staging desaparecen salvo que tengan Mercado Pago o una excepción.
- La app suma `react-native-webview`: el pago dentro de la app necesita un build nuevo. Expo Go ya lo trae.
