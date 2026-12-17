# 0073 — Inicio: tipos de local, «Hecho en casa», modo oscuro y destacados

- **Estado:** Aceptada
- **Fecha:** 2026-12-11
- **Reemplaza en parte:** ADR 0027 (los tipos de comida dejan de ir en el inicio).

## Contexto
- **Mezcla en el inicio.** Mostraba tipos de comida (Pizzas, Hamburguesas…) y rubros juntos. Ningún producto tenía categoría, así que elegir «Pizzas» dejaba la lista vacía. Además se mezclaban ilustraciones propias con emojis.
- **Súper en «Platos para probar».** La sección tomaba cualquier producto con foto. Apareció una lavandina de un supermercado.
- **Publicidad de comercios cerrados.** Los banners y las ofertas del inicio se mostraban igual.
- **«Sin stock» falso en helados.** Al completar los gustos, los demás decían «Sin stock».
- **Ofertas repetidas.** Las tarjetas decían «10% off» dos veces y no decían en qué productos.

## Decisión
- **7 tipos de local en el inicio,** cada uno con su ilustración: Comida, Heladerías, Panadería y pastelería, Kiosco, Bebidas, Súper y almacén, y Farmacias. *(Desde el 17/12/2026 son 6: Farmacias se sacó porque el SPEC deja los medicamentos afuera del lanzamiento.)*
  - Las categorías de producto quedan para filtrar dentro de cada local.
  - Se suman Viandas, Pan, Alfajores y budines, Box dulces e Hielo.
  - Se desactivan los emprendimientos que no son comida: ropa, artesanías, regalos y cosmética. No tenían productos.
- **«Hecho en casa»** (`merchants.homemade`): un sello que pone el admin, no un rubro.
  - El comercio sigue en su tipo de local y además aparece en la sección «Hecho en casa».
  - La migración se lo pone a los que estaban en el rubro Emprendedores.
- **Comida y abiertos.**
  - «Platos para probar» toma solo comercios de comida (categoría de cobro `GASTRONOMY`) abiertos ahora.
  - «Lo más pedido» toma solo comercios de comida.
  - Banners, ofertas y destacados muestran solo comercios abiertos ahora.
- **Secciones nuevas en el inicio:** «Envío gratis», «Hecho en casa» y «Nuevos en Pedilo».
  - Solo con comercios abiertos.
  - Cada una se muestra si tiene al menos 3 comercios.
- **Ofertas.** El descuento va una sola vez, seguido de a qué aplica con nombres reales («En Muzzarella y 2 productos más»). El título del comercio solo se muestra si no repite el descuento.
- **Helados.** «Sin stock» solo para lo que falta de verdad. Con el grupo completo, la app dice «Elegiste 4 de 4».
- **Efectivo en verde** en el checkout.
- **Modo oscuro.**
  - Sigue al celular. En «Cuenta» se puede fijar en «Automático», «Claro» u «Oscuro».
  - Usa una paleta de carbón cálido.
  - El mapa usa un estilo oscuro en Android; en iOS lo resuelve el sistema.
- **Destacado** (`featured_placements`). Un comercio va en los primeros lugares de la lista de su ciudad, con «Publicidad».
  - Por ahora lo carga el admin: comercio, ciudad, desde cuándo y cuántos días.
  - Precio: días × tarifa del día, editable en el admin junto con el cupo por ciudad (2 por defecto).
  - Se cobra al cargarlo, en la liquidación, como los banners. Sacarlo no devuelve el cobro.

## Consecuencias
- **Migraciones `0064` y `0065`.** La `0064` cambia el catálogo solo si ya estaba cargado; una base vacía no se toca y el seed nuevo ya trae la estructura.
- **Tarifa de arranque del destacado:** $1.500 por día. Se cambia en «Publicidad» del admin.
- **Ilustraciones (hoja 02).** Cada tipo de local lleva dos objetos que se ven en la mesa argentina (empanada y pizza, cucurucho y pote de kilo, medialuna y torta, alfajor y papas, gaseosa y cerveza, bolsa del súper, perfumería y cruz de farmacia, mermelada y pepas), con un color dominante distinto cada uno. Sin marcas ni envases que se parezcan a una.
- **Build nuevo.** La app lo necesita por el modo oscuro: `userInterfaceStyle` pasa a `automatic`.
- **Pendiente:** que el comercio pida el destacado desde su panel y medir sus vistas y toques, como los banners.
