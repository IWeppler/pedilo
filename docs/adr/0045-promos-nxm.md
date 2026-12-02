# 0045 — Promos N×M: 2x1, 3x2

- **Estado:** Aceptada
- **Fecha:** 2026-12-02

## Contexto
ADR 0030 dejó para después el BOGO de SPEC §12.4. Los comercios del piloto lo piden en forma de «2x1 en empanadas» o «3x2 en cervezas», casi siempre mezclando gustos.

## Decisión
- Un tercer tipo de descuento, `NXM`: `value` es cuántas lleva (N, de 2 a 10) y la columna nueva `pay_quantity` cuántas paga (M, de 1 a N − 1). La migración 0037 actualiza los checks.
- Vale como oferta automática o como cupón, con las mismas reglas de siempre: productos alcanzados, mínimo, fechas, cupo y la mejor promo del pedido (ADR 0030).
- **Cálculo** (`evaluatePromotion`):
  1. Se juntan las unidades de todos los productos alcanzados, así el 2x1 vale aunque se mezclen gustos.
  2. Se ordenan de la más cara a la más barata.
  3. En cada grupo completo de N salen gratis las N − M más baratas del grupo.

  Así nunca se regala la unidad más cara, y las unidades que no completan un grupo pagan entero.
- La etiqueta es «2x1» o «3x2». En el listado de la ciudad un N×M compite como porcentaje (un 2x1 equivale al 50%). No hay precio tachado en el menú, porque el descuento depende de cuántas unidades se lleven.
- **Panel:** una tercera opción, «2x1, 3x2…», con los campos «Lleva» y «Paga».

## Consecuencias
- Un 2x1 sobre todo el menú regala la unidad más barata de cada par aunque sean productos distintos. El panel recomienda elegir los productos.
- La comisión se sigue calculando sobre el subtotal ya descontado (lo paga el comercio).
