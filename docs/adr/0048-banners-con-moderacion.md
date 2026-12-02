# 0048 — Banners de los comercios con moderación

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
Los comercios van a poder pagar por aparecer destacados en la app. Una publicidad mal hecha perjudica al comercio y a Pedilo, así que no puede publicarse sola. Las promos de precio (ADR 0030, 0045 y 0046) no pasan por esta revisión: no llevan imagen, la app las dibuja con un diseño fijo y la API ya las valida.

## Decisión
- **Ubicación:** un carrusel en la home de la app, por ciudad, con la etiqueta «Publicidad». El banner se muestra en una ciudad donde el comercio tiene sucursal.
- **Imagen:**
  - JPG, PNG o WebP, hasta 2 MB.
  - Se recorta a 2:1 alrededor del punto que elige el comercio (`focusX`/`focusY`). El recorte tiene que medir al menos 720 × 360; si no, se rechaza con `LOW_RESOLUTION`.
  - Se guarda en 1080 × 540 WebP, para pantallas 3x. El comercio no necesita saber diseñar: sube la foto y elige el encuadre.
- **Estados guardados:** borrador, en revisión, aprobado y rechazado (este último con motivo obligatorio). «Programado», «activo», «pausado» y «finalizado» salen de las fechas y de la pausa.
  - Un rechazado se corrige y se reenvía. Así funciona «pedir cambios».
  - Aprobado, el contenido queda bloqueado (`BANNER_LOCKED`): el comercio solo puede pausarlo, y para cambiarlo arma otro.
  - Todo queda en el historial (`ad_banner_events`).
- **Reglas comerciales:**
  - Dura hasta 90 días.
  - Precio = días × precio por día. Se cotiza al enviarlo y se cobra al aprobarse, como un asiento `AD_FEE` en la liquidación semanal.
  - Cupo por ciudad: hasta N banners aprobados que se superpongan en fechas; si no hay lugar, `NO_SLOTS`. La ciudad se bloquea al aprobar, para que dos aprobaciones simultáneas no pasen el cupo.
  - Pausar no devuelve el cobro. Si el comercio está suspendido, sus banners dejan de verse.
- **Tarifa y cupo:** los define el admin desde «Moderación publicitaria», no un `.env`. Se guardan en `ad_settings`, una sola fila que arranca en $2.000 por día y 6 por ciudad. Cambiarlos no toca el precio de los banners ya enviados.
- **Moderación:** en el admin, «Moderación publicitaria», con aprobar o rechazar con motivo.
  - **Qué revisa el admin a mano:** que se lea bien, que no esté pixelado, que no tenga marcas de agua de terceros, que sea del comercio y que los precios sean reales.
  - **Contacto:** el banner no puede llevar teléfonos, WhatsApp ni links. Además de evitar engaños, saca el pedido de Pedilo (ADR 0038).
  - **Alcohol:** si promociona alcohol, tiene que llevar la leyenda que exige la ley de publicidad de bebidas alcohólicas (Ley 24.788, a confirmar).
- **Métricas:** impresiones y clics por día en `ad_banner_stats`. La app registra una impresión por banner y por sesión.

## Consecuencias
- Las tarifas por ubicación, las pujas y las posiciones patrocinadas en los listados quedan para otro ADR.
- Si un banner se rechaza después de cobrado, la devolución es un ajuste manual del admin.
