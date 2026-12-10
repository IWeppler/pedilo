# Modelo de negocio y piloto en Tostado

- **Estado:** Implementado en parte el 2026-12-10 ([ADR 0066](adr/0066-tarifa-de-servicio-y-cuota-mensual.md)): tarifa de servicio de $300 al cliente y cuota de $25.000 por comercio, sin comisión por pedido. El pago con link de Mercado Pago y la mora, el mismo día ([ADR 0068](adr/0068-pago-del-comercio-y-mora.md)).
- **Fecha:** 2026-12-02
- **Reemplaza:** la comisión plana del 3% del ADR 0033

## Resumen

Los comercios pagan una cuota fija de $25.000 por mes, y el cliente paga una tarifa de servicio de $300 por pedido. Los emprendedores sin local pagan solo cuando venden, y los eventos benéficos no pagan.

El piloto arranca sin cobrar nada. La tarifa al cliente se empieza a cobrar en el mes 3, y la cuota de los comercios en el mes 4. La meta es ganar al menos $700.000 por mes. Con unos 20 comercios, se alcanza con alrededor de 40 pedidos por día.

## Planes para comercios

| | Plan Local | Plan Emprendedor | Eventos benéficos |
|---|---|---|---|
| Para quién | Locales que atienden todos los días | Emprendedoras sin local, venta por temporada | Rifas, ollas populares, eventos a beneficio |
| Qué pagan | $25.000 por mes | $0 fijo + 5% por pedido, con un tope de $30.000 por mes | Nada |
| Por qué | Monto fijo, fácil de explicar | Paga solo cuando vende, y nunca más que un local | Imagen de marca; lo activa el admin |

- Como máximo dos planes pagos, para que sea simple de explicar.
- Todos los montos se editan desde el admin, nunca por variables de entorno. Con la inflación, los montos fijos en pesos hay que actualizarlos seguido.
- Al Plan Emprendedor se le cobra por pedido porque, si un mes no vende, no tiene que pagar.

## Tarifa de servicio al cliente

- **$300 por pedido**, sea cual sea el medio de pago.
- Es el 2,5% de un pedido de $12.000, y menos que el envío, que hoy promedia $500.
- En el checkout se muestra como «Tarifa de servicio», sin esconderla.
- **Cómo se cobra:**
  - Con tarjeta o Mercado Pago, Mercado Pago la retiene en el momento del pago (`application_fee`). El cliente paga una sola vez; el pago se reparte entre dos partes, el comercio y Pedilo.
  - En efectivo o por transferencia, la cobra el comercio y queda como deuda con Pedilo. Se salda en el pago mensual.

## Calendario del piloto

| Mes | Qué pasa | Qué cobra Pedilo |
|---|---|---|
| 1 | Se suman comercios y cargan sus menús | Nada |
| 2 | Se sale a buscar clientes | Nada |
| 3 | Uso normal | Tarifa de servicio ($300) |
| 4 | Uso normal | Tarifa de servicio + planes |

- La cuota a los comercios empieza en el mes 4 para que lleguen con dos meses de pedidos reales.
- Desde el primer día, cada comercio sabe cuánto va a pagar y desde cuándo. Así, el primer cobro no es una sorpresa.
- La fecha de fin del piloto se edita desde el admin.

## Pago mensual y mora

Cada comercio hace un solo pago por mes desde su panel, con link de Mercado Pago. Ese pago incluye:

- su plan;
- las tarifas de servicio de los pedidos que cobró en efectivo o por transferencia.

Si no paga, la mora es escalonada:

1. **Día 1:** aviso en el panel: «Tenés un pago pendiente».
2. **Día 5:** «Si no lo pagás, en 5 días tu comercio deja de aparecer en la app».
3. **Día 10:** el comercio se pausa y no aparece en la app de clientes. Al pagar se reactiva solo.

Descontar el plan de las ventas con tarjeta también es posible, pero complica más que el link. Además, el comercio que vende casi todo en efectivo no tendría de dónde descontar.

## Números

**Supuestos:**
- 15 comercios en el Plan Local y 5 emprendedores.
- Ticket promedio de $12.000.
- Dólar a $1.500 (ajustar al del día).

**Costos de infraestructura: unos USD 70 por mes, alrededor de $105.000.**

| Servicio | Costo |
|---|---|
| Supabase | USD 25 por mes |
| Vercel | USD 20 por mes |
| Fly (API) | entre USD 5 y 15 por mes, estimado |
| Sentry | Gratis al principio |
| Dominio | USD 10 por año |
| Apple App Store | USD 99 por año |
| Google Play | USD 25, una sola vez |

**Escenarios por mes:**

| Pedidos por día | Tarifa de servicio | Planes Local (15 × $30.000) | Infraestructura | Queda |
|---|---|---|---|---|
| 30 | $270.000 | $450.000 | −$105.000 | ~$615.000 |
| 40 | $360.000 | $450.000 | −$105.000 | ~$705.000 |
| 60 | $540.000 | $450.000 | −$105.000 | ~$885.000 |

- La meta de $700.000 se alcanza con unos **40 pedidos por día**, unos 2 por comercio.
- Los emprendedores suman algo más, que no está contado.
- Falta restar la cuota del monotributo y las comisiones de Mercado Pago sobre los pagos que recibe Pedilo.
- El monotributo tiene un tope de facturación anual: confirmar la categoría con un contador.
- **Estacionalidad:** si el piloto arranca en verano, las heladerías inflan los números. Al medir, conviene separarlas del resto.

## Metas del piloto

Para el final del mes 3:

- [ ] 15 comercios activos, cada uno con al menos 10 pedidos por semana
- [ ] 30 pedidos por día o más en toda la ciudad
- [ ] Cuando empiece el cobro en el mes 4, que al menos el 70% de los comercios siga

## Marketing y merch

Por etapas, de lo más barato a lo más caro.

**Ya, en el piloto**
- Stickers para la vidriera, «Pedí por Pedilo», con un QR que abre ese comercio en la app.
- Displays de cartón armables para mostradores y escritorios, con el mismo QR.
- Cupones de descuento en las mesas de los restaurantes: el que come en el local se lleva el cupón para su primer pedido por la app.

**Mes 2, para buscar clientes**
- Cupones de descuento para el primer pedido. Las promos pagadas por Pedilo ya están en el código y se compensan en la liquidación.

**Cuando el piloto funcione**
- Remeras para los repartidores.
- **Bolsas y cajas por convenio**, sin que Pedilo pague el 100%:
  - Pedilo arregla con un proveedor de packaging de la zona.
  - Los comercios que compren bolsas o cajas con el logo de Pedilo obtienen un descuento en su compra.
  - El proveedor gana volumen, el comercio paga menos y Pedilo gana visibilidad en cada pedido.

## Pago por transferencia

**Hoy ya existe** (ADR 0011 y 0043):
- El comercio carga su alias o CBU y el titular de la cuenta.
- Al terminar la compra, el cliente ve esos datos, transfiere desde su banco y puede subir el comprobante.
- El comercio ve el pedido con el comprobante y toca «Me llegó la transferencia».

**Lo que no se puede: que se confirme solo.**
- Una transferencia común va directo a la cuenta del comercio.
- Pedilo no tiene forma de enterarse de que llegó: haría falta acceso al banco del comercio, y los bancos no lo dan.
- Un comprobante se puede falsificar, así que no alcanza para dar el pedido por pagado.

**Alternativa con confirmación automática:** pagar con Mercado Pago usando dinero en cuenta. Para el cliente es casi lo mismo que una transferencia, y el pago se confirma solo. Ese flujo ya está hecho.

**Consecuencia para el cobro:** en una transferencia, Pedilo no retiene nada. La tarifa de servicio queda como deuda del comercio, igual que en efectivo.

## Qué hay que construir

1. Planes asignables por comercio desde el admin (Local, Emprendedor o Gratis), con montos editables.
2. La tarifa de servicio en el checkout. Con tarjeta la retiene Mercado Pago; en efectivo y por transferencia queda como deuda del comercio.
3. ✅ El pago mensual desde el panel del comercio, con link de Mercado Pago y la mora escalonada (ADR 0068).
4. La fecha de fin del piloto, editable desde el admin.

**Orden:** primero la tarifa de servicio, que se cobra desde el mes 3. Los planes y el pago mensual, para el mes 4.

## Pendientes

- Hablar con 3 o 4 comercios antes de lanzar, y confirmar que aceptan $30.000 por mes.
- Confirmar con un contador la categoría de monotributo y si los precios incluyen IVA.
- Definir el porcentaje exacto del Plan Emprendedor (propuesta: 5%).
- Elegir el proveedor de packaging para el convenio.
- Sumar ciudades vecinas a Tostado: decidir si los precios van a ser los mismos o distintos por ciudad.
