import { formatARS } from "@pedilo/domain";

import { adminCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";
import { SortableTable } from "./sortable-table";

export async function SalesTab({ query, toolbar }: TabProps) {
  const report = await adminCall((api) => api.GET("/v1/admin/reports/sales", { params: { query } }));
  const { totals, previous, banners } = report;

  return (
    <>
      {toolbar(report)}
      <p className="text-sm text-muted-foreground">
        Pedidos completados (entregados o retirados), fechados el día en que se completaron. Ventas y ticket promedio sobre el subtotal: los
        productos, sin envío ni tarifa de servicio.
      </p>

      <KpiRow>
        <Kpi label="Ventas" value={formatARS(totals.salesMinor)} current={totals.salesMinor} previous={previous.salesMinor} />
        <Kpi label="Pedidos" value={num(totals.orders)} current={totals.orders} previous={previous.orders} />
        <Kpi
          label="Ticket promedio"
          value={totals.averageTicketMinor === null ? "—" : formatARS(totals.averageTicketMinor)}
          current={totals.averageTicketMinor}
          previous={previous.averageTicketMinor}
        />
        <Kpi label="CTR de los banners" value={pct(banners.ctr)} hint={`${num(banners.clicks)} clics de ${num(banners.impressions)} impresiones`} />
      </KpiRow>

      <Section title="Por rubro" description="Rubro actual de cada comercio.">
        <SortableTable
          rowKey="categoryId"
          initialSort="salesMinor"
          empty="Sin ventas en el período."
          columns={[
            { key: "name", label: "Rubro", kind: "text" },
            { key: "merchants", label: "Comercios", kind: "number", className: "hidden sm:table-cell" },
            { key: "orders", label: "Pedidos", kind: "number" },
            { key: "salesMinor", label: "Ventas", kind: "money" },
            { key: "share", label: "% ventas", kind: "percent", className: "hidden md:table-cell" },
            { key: "averageTicketMinor", label: "Ticket prom.", kind: "money" },
          ]}
          rows={report.byCategory.map((c) => ({ ...c, share: totals.salesMinor > 0 ? c.salesMinor / totals.salesMinor : null }))}
        />
      </Section>

      <Section title="Por comercio" description="Solo los comercios con pedidos completados en el período.">
        <SortableTable
          rowKey="merchantId"
          initialSort="salesMinor"
          empty="Sin ventas en el período."
          columns={[
            { key: "name", label: "Comercio", kind: "text" },
            { key: "categoryName", label: "Rubro", kind: "text", className: "hidden md:table-cell" },
            { key: "orders", label: "Pedidos", kind: "number" },
            { key: "salesMinor", label: "Ventas", kind: "money" },
            { key: "averageTicketMinor", label: "Ticket prom.", kind: "money" },
          ]}
          rows={report.byMerchant}
        />
      </Section>

      <Section title="Banners publicitarios" description="Una impresión por banner y sesión de la app; un clic por toque.">
        <SortableTable
          rowKey="bannerId"
          initialSort="clicks"
          empty="Ningún banner se vio en el período."
          columns={[
            { key: "title", label: "Banner", kind: "text" },
            { key: "merchantName", label: "Comercio", kind: "text", className: "hidden md:table-cell" },
            { key: "impressions", label: "Impresiones", kind: "number" },
            { key: "clicks", label: "Clics", kind: "number" },
            { key: "ctr", label: "CTR", kind: "percent" },
          ]}
          rows={banners.items}
        />
      </Section>
    </>
  );
}
