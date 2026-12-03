import { formatARS } from "@pedilo/domain";

import { SortableTable } from "@/components/sortable-table";
import { merchantCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";

export async function MarketingTab({ merchantId, query, toolbar }: TabProps) {
  const r = await merchantCall(
    (api) => api.GET("/v1/merchants/{merchantId}/reports/marketing", { params: { path: { merchantId }, query } }),
    { notFoundOn404: true },
  );
  const { banners, offers, promotions } = r;
  type Placement = typeof banners;

  const placementTable = (p: Placement, empty: string) => (
    <SortableTable
      rowKey="id"
      initialSort="orders"
      empty={empty}
      columns={[
        { key: "title", label: "Título", kind: "text" },
        { key: "impressions", label: "Impresiones", kind: "number", className: "hidden sm:table-cell" },
        { key: "clicks", label: "Clics", kind: "number" },
        { key: "ctr", label: "CTR", kind: "percent", className: "hidden md:table-cell" },
        { key: "orders", label: "Pedidos", kind: "number" },
        { key: "salesMinor", label: "Ventas", kind: "money", className: "hidden md:table-cell" },
      ]}
      rows={p.items}
    />
  );

  return (
    <>
      {toolbar(r)}

      <Section
        title="Rendimiento publicitario"
        description="Pedidos atribuidos: los que te hizo un cliente dentro de las 24 h después de tocar tu banner (cuenta el último toque). Es un piso: quien vio el banner y entró por otro lado no se cuenta."
      >
        <KpiRow>
          <Kpi label="Impresiones" value={num(banners.impressions)} hint="Veces que se vio tu banner (una por sesión)" />
          <Kpi label="Clics" value={num(banners.clicks)} hint="Veces que lo tocaron" />
          <Kpi label="CTR" value={pct(banners.ctr)} hint="Clics sobre impresiones" />
          <Kpi label="Pedidos atribuidos" value={num(banners.orders)} hint={`${formatARS(banners.salesMinor)} en ventas · conversión ${pct(banners.conversion)}`} />
        </KpiRow>
        {placementTable(banners, "Tus banners no se vieron en el período.")}
      </Section>

      <Section
        title="Tu oferta en el inicio de la app"
        description={`Tu oferta más llamativa aparece en el inicio de la app. ${num(offers.clicks)} clics de ${num(offers.impressions)} impresiones · ${num(offers.orders)} pedidos atribuidos, ${formatARS(offers.salesMinor)}.`}
      >
        {placementTable(offers, "Tus ofertas no se vieron en el inicio en el período.")}
      </Section>

      <Section title="Promociones" description="Sobre los pedidos entregados o retirados del período.">
        <KpiRow>
          <Kpi label="Descuentos que pusiste vos" value={formatARS(promotions.merchantDiscountMinor)} hint="Tus ofertas y cupones" />
          <Kpi label="Descuentos que puso Pedilo" value={formatARS(promotions.platformDiscountMinor)} hint="Te los acreditamos en la liquidación" />
          <Kpi label="Ventas con cupón" value={formatARS(promotions.couponSalesMinor)} hint={`${num(promotions.couponOrders)} pedidos con cupón`} />
          <Kpi label="Pedidos con promo" value={num(promotions.items.reduce((s, p) => s + p.uses, 0))} hint="Una promo de Pedilo y una tuya pueden sumarse en el mismo pedido" />
        </KpiRow>
        <SortableTable
          rowKey="key"
          initialSort="uses"
          empty="No se usaron promociones en el período."
          columns={[
            { key: "title", label: "Promoción", kind: "text" },
            { key: "paidBy", label: "La paga", kind: "text", className: "hidden sm:table-cell" },
            { key: "uses", label: "Usos", kind: "number" },
            { key: "salesMinor", label: "Ventas", kind: "money" },
            { key: "discountMinor", label: "Descuento", kind: "money" },
          ]}
          rows={promotions.items.map((p) => ({
            key: `${p.paidBy}:${p.id}`,
            title: p.coupon ? `${p.title} (cupón ${p.coupon})` : p.title,
            paidBy: p.paidBy === "PEDILO" ? "Pedilo" : "Vos",
            uses: p.uses,
            salesMinor: p.salesMinor,
            discountMinor: p.discountMinor,
          }))}
        />
      </Section>
    </>
  );
}
