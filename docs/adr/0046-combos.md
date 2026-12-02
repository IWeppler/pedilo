# 0046 — Combos

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
SPEC §12.4 y ADR 0030 dejaron los combos para después. Decisión del usuario: el combo es un producto del menú que se arma con productos existentes y tiene precio fijo. No es una regla automática del carrito.

## Decisión
- **Tabla `combo_items`** (migración 0038): guarda el combo, el producto incluido, la cantidad (1–20) y el orden. Las dos FK van en cascada.
  - El combo es un producto común, con su propio precio, foto, sección y grupos de opciones. Para elegir algo adentro, como la bebida, se usa un grupo de opciones.
- **Reglas al guardar:**
  - Trae hasta 10 productos, todos activos y del mismo comercio, sin repetir ni incluirse a sí mismo.
  - No hay combos de combos: un combo no puede llevar otro combo, y un producto que ya está dentro de un combo no puede volverse combo.
  - En `PUT`, si no se manda `comboItems` no cambia nada; si se manda vacío, deja de ser combo. Duplicar un combo copia lo que trae.
- **Disponibilidad:** si algún producto incluido está pausado o archivado, el combo figura no disponible en el menú público y el pedido lo rechaza (`PRODUCT_UNAVAILABLE`). Así no se vende algo que la cocina no puede armar.
- **Pedido:** `order_items.combo_items` (jsonb) guarda lo que traía el combo, con nombre y cantidad, como snapshot.
  - La comanda del panel lo muestra como «Trae: …», y la app lo muestra en el producto y en el detalle del pedido.
  - El precio es el del combo; la comisión y las promos lo tratan como cualquier producto.
- **Panel:** el editor de producto tiene «Convertir en combo», con filas de cantidad y producto.

## Consecuencias
- No se descuenta stock por componente, porque no hay stock (ADR 0006).
- «Solo mayores de 18» no se hereda: si el combo trae alcohol, el comercio lo marca en el combo.
