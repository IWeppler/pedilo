# ADR 0104: Campañas y momentos del día en el inicio

Estado: aceptado
Fecha: 2026-12-18

## Contexto

El inicio de la app muestra lo mismo a las 8 de la mañana un martes que la noche de un clásico. La
ventaja de Voyya frente a una app nacional es saber qué pasa en el pueblo: el partido del club, San
Valentín, la fiesta local. Hasta ahora, cambiar el inicio para una ocasión obligaba a tocar el código
y publicar la app.

## Decisión

- **Campañas** (admin → Marketing → Campañas). Cada campaña es de una ciudad y tiene:
  - el título que ve el cliente ("El clásico se vive en casa"), una bajada y una imagen 2:1 opcional;
  - fechas de inicio y fin, una franja diaria opcional (puede pasar la medianoche) y días de la semana;
  - productos elegidos a mano, que van primeros, y tipos de comida que suman productos con foto;
  - comercios participantes: se muestran debajo, y si los hay, los tipos de comida se buscan solo en ellos;
  - una prioridad (con dos a la vez, gana la más alta) y un patrocinador opcional ("Con …").

  El estado (programada, activa, pausada, terminada) sale de las fechas. Aparece y se va sola, sin
  publicar la app. No es un descuento: es ayudar a encontrar algo para la ocasión.
- **Plantillas** (`CAMPAIGN_TEMPLATES`). Las de fecha fija se cargan solas con la próxima fecha: San
  Valentín, Semana Santa (calculada desde la Pascua), 9 de Julio, Día del Amigo y Navidad. Las que
  cambian cada vez (el clásico, el partido del pueblo, la fiesta, lluvia y calor) traen el título y
  los tipos de comida, y las fechas se cargan a mano.
- **Momentos del día.** Si no hay campaña, el inicio muestra una colección según la hora de la ciudad:
  - desayuno: "Arrancá bien el día";
  - almuerzo: "¿Qué almorzamos hoy?", que el domingo es "Domingo sin cocinar";
  - merienda: "Algo rico para la merienda";
  - cena: "La cena está resuelta", que viernes y sábado es "El finde se disfruta".

  Cada momento tiene tipos de comida por defecto y el admin los puede cambiar. Con menos de 3 platos,
  o entre la 1 y las 6 de la mañana, no se muestra.
- **Solo lo que se puede pedir:** productos de comercios abiertos, con stock.
- **API:**
  - `GET /public/cities/:slug/moment` devuelve la campaña o el momento del día, con cache de 30 s;
  - `POST /public/campaigns/:id/events` cuenta vistas, toques y agregados;
  - CRUD en `/admin/campaigns`, la imagen, la búsqueda de productos (`/admin/campaign-products`) y
    `/admin/home-dayparts`;
  - migración `0080`.
- **Métricas** por campaña: vistas, toques, CTR, agregados al carrito, pedidos completados, clientes
  nuevos, ventas y descuentos. Los pedidos se atribuyen como con banners y ofertas (ADR 0050): el
  toque guarda el origen `CAMPAIGN` y, si el cliente pide en ese comercio dentro de las 24 h, el
  pedido lo lleva.
- **Inicio de la app:** la campaña va debajo de las categorías, arriba de los banners. El momento del
  día va después de las ofertas.

## Consecuencias

- Marketing local sin depender de una versión nueva de la app.
- Alguien del equipo tiene que cargar las campañas: las plantillas lo hacen rápido.
- Pendiente: las campañas por clima necesitan un servicio del clima. Por ahora "lluvia" y "calor" se
  activan a mano.
