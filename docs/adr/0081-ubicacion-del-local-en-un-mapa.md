# ADR 0081: Ubicación del local en un mapa

Estado: aceptado
Fecha: 2026-12-15

## Contexto

En «Local y entregas» la ubicación se cargaba pegando latitud y longitud de Google Maps. Sin ella no se
puede cobrar el envío por distancia (ADR 0037), y un comerciante no tiene por qué saber qué es una coordenada.

## Decisión

- **Mapa de OpenStreetMap con Leaflet.** Gratis y sin clave, la misma fuente que la búsqueda de
  direcciones (ADR 0069). Se baja solo si hay un punto o se toca «Marcar en el mapa».
- **Pin fijo en el centro**, como en la app de clientes (ADR 0023). El mapa queda quieto hasta tocar
  «Mover el pin»: al desplazar la página en el celular no se cambia la ubicación sin querer.
- **Arranca en la dirección escrita**, con `/v1/places`. Si solo se encuentra la calle o el pueblo, el punto
  no se da por marcado hasta que la persona mueve el mapa. También se puede usar la ubicación del equipo.
- **Se conserva el campo de coordenadas**, plegado: sirve si el mapa no carga.
- **Primer comercio de una ciudad:** sin locales ubicados, la API busca el centro de la ciudad en Photon en
  vez de buscar la calle en todo el país. `/v1/places/autocomplete` devuelve ese centro en `center`.

## Consecuencias

- El servidor de mapas de OpenStreetMap permite el uso normal, pero no garantiza disponibilidad. Con mucho
  uso conviene un proveedor pago: se cambia con `NEXT_PUBLIC_MAP_TILES_URL`.
- El navegador del comerciante pide las imágenes directo a OpenStreetMap: figura en la política de privacidad.
- Hasta publicar la API nueva, si no aparece la calle el mapa abre en todo el país.
