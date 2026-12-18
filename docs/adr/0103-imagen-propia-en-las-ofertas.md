# ADR 0103: Imagen propia en las ofertas del inicio

Estado: aceptado
Fecha: 2026-12-18

## Contexto

La tarjeta de una oferta en el inicio de la app escribe el descuento, a qué aplica y el comercio sobre la foto del
comercio, oscurecida. Los comercios quieren usar su propio arte, hecho con IA, en Canva o con un diseñador. El
problema de dejar que la imagen traiga todo el texto: si el comercio cambia la promo o la promo termina, la imagen
queda mintiendo; además el texto chico no se lee en el celular y los lectores de pantalla no lo leen.

## Decisión

- La oferta puede tener una **imagen propia**, 2:1, que diseña el comercio. Solo las ofertas: los cupones no salen en
  el inicio.
- La app la muestra entera, salvo la **franja de abajo** (`PROMO_IMAGE.textZone`, el 40% del alto). Ahí la app pone
  siempre el descuento real y el nombre del comercio sobre un degradé. El dato que tiene que ser verdad lo escribe
  Voyya, nunca la imagen.
- **El comercio hace todo; Voyya solo modera.** En el panel, la promo tiene una tarjeta "Imagen para el inicio de la
  app":
  - subir la imagen y elegir el encuadre;
  - una vista previa al tamaño de la app, que marca la "Franja de Voyya";
  - tres recomendaciones: lo de arriba es tuyo, no escribas el descuento, usá letras grandes.
- **Revisión:** cada imagen nueva queda `IN_REVIEW`. Voyya la aprueba o la rechaza con un motivo concreto desde
  Publicidad, con motivos frecuentes. No se cobra. Mientras no esté aprobada, la tarjeta se ve como siempre.
- API:
  - `PUT` y `DELETE /merchants/:id/promotions/:id/image` (solo el dueño);
  - `GET /admin/promotion-images`;
  - `POST /admin/promotion-images/:id/approve` y `.../reject`.
  
  La oferta pública suma `imageUrl`, solo si la imagen está aprobada. Migración `0079`.
- No hay generación con IA dentro de Voyya: el comercio trae su imagen.

## Consecuencias

- El comercio luce su marca sin que el descuento quede desactualizado.
- Moderar suma trabajo al equipo; los motivos frecuentes lo hacen rápido.
- Si cambia el alto de la franja, hay que avisar a los comercios: sus diseños ya contemplan el 40%.
