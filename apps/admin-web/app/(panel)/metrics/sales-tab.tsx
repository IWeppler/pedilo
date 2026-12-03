import { formatARS } from "@pedilo/domain";

import { adminCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";
import { SortableTable } from "./sortable-table";

export async function SalesTab({ query, toolbar }: TabProps) {
  const report = await loadReport(query);
  const { totals, previous, banners, offers } = report;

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
        <Kpi
          label="Pedidos desde banners y ofertas"
          value={num(banners.orders + offers.orders)}
          hint={`${formatARS(banners.salesMinor + offers.salesMinor)} en ventas`}
        />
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

      <Section
        title="Banners publicitarios"
        description={`Una impresión por banner y sesión de la app; un clic por toque. ${summary(banners)}`}
      >
        <PlacementTable items={banners.items} empty="Ningún banner se vio en el período." />
      </Section>

      <Section title="Ofertas de la home" description={`Las ofertas de los comercios en el inicio de la app. ${summary(offers)}`}>
        <PlacementTable items={offers.items} empty="Ninguna oferta se vio en el período." />
      </Section>
    </>
  );
}

type Placement = Awaited<ReturnType<typeof loadReport>>["banners"];
const loadReport = (query: TabProps["query"]) => adminCall((api) => api.GET("/v1/admin/reports/sales", { params: { query } }));

/** Resumen de una sección: lo que se vio, lo que se tocó y lo que se vendió. */
function summary(p: Placement) {
  return `${num(p.clicks)} clics de ${num(p.impressions)} impresiones (CTR ${pct(p.ctr)}) · ${num(p.orders)} pedidos completados, ${formatARS(p.salesMinor)} · conversión ${pct(p.conversion)}.`;
}

/**
 * Pedidos = completados en ese comercio después de tocar el banner o la oferta (hasta 24 h, último
 * toque, ADR 0050). Conversión = pedidos / clics.
 */
function PlacementTable({ items, empty }: { items: Placement["items"]; empty: string }) {
  return (
    <SortableTable
      rowKey="id"
      initialSort="orders"
      empty={empty}
      columns={[
        { key: "title", label: "Título", kind: "text" },
        { key: "merchantName", label: "Comercio", kind: "text", className: "hidden md:table-cell" },
        { key: "impressions", label: "Impresiones", kind: "number", className: "hidden sm:table-cell" },
        { key: "clicks", label: "Clics", kind: "number" },
        { key: "ctr", label: "CTR", kind: "percent", className: "hidden lg:table-cell" },
        { key: "orders", label: "Pedidos", kind: "number" },
        { key: "salesMinor", label: "Ventas", kind: "money", className: "hidden md:table-cell" },
        { key: "conversion", label: "Conversión", kind: "percent" },
      ]}
      rows={items}
    />
  );
}
