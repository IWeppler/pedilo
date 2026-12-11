# 0069 — Autocompletado de direcciones con Google Places

- **Estado:** Aceptada
- **Fecha:** 2026-12-11

## Contexto
En el registro («Un paso más») y en «Nueva dirección», la dirección era un campo libre. Después el cliente marcaba el punto en el mapa (ADR 0023), que arrancaba en lo que encontraba el geocodificador del teléfono. Casi todas las apps sugieren la dirección mientras se escribe, y al elegirla ya queda ubicada.

## Decisión
- **Proveedor:** Google Places API (New). Tiene la mejor cobertura de calles y alturas en pueblos chicos.
  - Se descartaron Georef, que da solo direcciones y con calidad desigual, y OpenStreetMap, que casi no tiene alturas en pueblos chicos.
- **La consulta pasa por la API** (`GET /v1/places/autocomplete` y `GET /v1/places/details`), con sesión iniciada:
  - La clave (`GOOGLE_PLACES_API_KEY`) queda en el servidor.
  - Se puede cambiar de proveedor sin publicar una versión de la app: está detrás de la interfaz `PlacesProvider`.
  - Respuestas en caché 10 minutos y límite por IP (120 búsquedas y 60 detalles por minuto).
- **Cerca de la ciudad:**
  - Las sugerencias se limitan a 20 km del centro de la ciudad elegida en la app. El centro es el promedio de sus sucursales con ubicación, porque las ciudades no guardan coordenadas.
  - Sin sucursales ubicadas, busca en toda la Argentina.
- **Cobro por sesión:** la app genera un token por búsqueda y lo manda en las sugerencias y en el detalle. Google cobra la búsqueda y el detalle como una sola sesión.
- **Al elegir una sugerencia con altura:** se completan calle y número y el punto en el mapa queda marcado. El cliente lo ve en la vista previa y puede corregirlo como siempre.
- **Sin altura** (solo la calle): se completa la calle, se pide el número y no se marca el punto.
- Debajo de las sugerencias dice «Sugerencias de Google Maps», como piden las condiciones de Google cuando se muestran sin su mapa.
- **Sin clave, o si Google no responde:** la API responde 503 y la app deja el campo libre, como antes.

## Consecuencias
- Hay que habilitar «Places API (New)» en Google Cloud, con facturación, y cargar `GOOGLE_PLACES_API_KEY` en la API.
  - Conviene una clave restringida a esa API.
  - El cupo gratis por mes alcanza para el piloto; pasado el cupo, se paga por sesión.
- Sin cambios en la base. Las direcciones se guardan igual que antes, con su punto (ADR 0023).
- Las apps necesitan una versión nueva (o una actualización por EAS Update) para mostrar las sugerencias.
