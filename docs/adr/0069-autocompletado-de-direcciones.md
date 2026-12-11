# 0069 — Autocompletado de direcciones

- **Estado:** Aceptada
- **Fecha:** 2026-12-11

## Contexto
En el registro («Un paso más») y en «Nueva dirección», la dirección era un campo libre. Después el cliente marcaba el punto en el mapa (ADR 0023), que arrancaba en lo que encontraba el geocodificador del teléfono. Casi todas las apps sugieren la dirección mientras se escribe.

## Decisión
- **Proveedor: OpenStreetMap, a través de Photon** (por defecto, el servidor público `photon.komoot.io`). Es gratis y no pide clave.
  - Conoce bien las calles de Tostado, pero tiene pocas alturas cargadas.
  - Se descartó Georef (la API del gobierno): no tiene ninguna calle de Tostado ni del departamento 9 de Julio.
- **Google Places API (New) queda escrito pero comentado** (`modules/places/google.ts`) hasta probarlo. Tiene la mejor cobertura de alturas, pero pide habilitar la facturación en Google Cloud con un pago por adelantado. El archivo dice cómo activarlo.
- **La consulta pasa por la API** (`GET /v1/places/autocomplete` y `GET /v1/places/details`), con sesión iniciada:
  - El proveedor está detrás de la interfaz `PlacesProvider`: se cambia sin publicar una versión de la app.
  - Respuestas en caché 10 minutos y límite por IP (120 búsquedas y 60 detalles por minuto).
- **Cerca de la ciudad:** solo calles y casas a 20 km del centro de la ciudad elegida en la app. El centro es el promedio de sus sucursales con ubicación, porque las ciudades no guardan coordenadas. Sin sucursales ubicadas, busca en todo el país.
- **Cómo se arma cada sugerencia con OpenStreetMap:**
  - Si OSM tiene la casa (calle y altura), se sugiere con su punto exacto.
  - Si el cliente escribió el número y OSM solo tiene la calle, se sugiere «calle + número escrito» y el punto no se marca. El cliente lo ubica en el mapa, como antes.
  - Con número, se busca también la calle sola: OSM tiende a preferir una casa de otra calle parecida.
  - Una calle partida en varios tramos sale una sola vez; se compara sin acentos.
- **El detalle (`details`) dice si el punto es exacto** (`precise`). La app marca el punto solo si es exacto y la dirección tiene altura.
  - Photon no tiene un pedido de detalle: el `placeId` lleva los datos de la sugerencia codificados y el servidor no guarda estado.
- **Atribución:** debajo de las sugerencias dice «Datos © OpenStreetMap», como pide la licencia de OSM.
- **Si el proveedor no responde** (el Photon público limita los pedidos), la API responde 503 y el cliente escribe la dirección a mano. Con `PHOTON_URL` vacío el autocompletado queda apagado.

## Consecuencias
- No hace falta clave ni facturación.
- El servidor público de Photon no garantiza el servicio. Si crece el uso, conviene alojar uno propio (`PHOTON_URL`) o activar Google.
- Sin cambios en la base. Las direcciones se guardan igual que antes, con su punto (ADR 0023).
- Las apps necesitan una versión nueva (o una actualización por EAS Update) para mostrar las sugerencias.
