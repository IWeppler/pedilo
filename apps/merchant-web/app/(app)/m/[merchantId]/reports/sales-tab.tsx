import { formatARS } from "@pedilo/domain";

import { SortableTable } from "@/components/sortable-table";
import { merchantCall } from "@/lib/api";

import { Kpi, KpiRow, num, PAYMENT_LABELS, pct, Section, type TabProps } from "./parts";
import { SalesChart } from "./sales-chart";

const FULFILLMENT_LABELS = { DELIVERY: "Con envío", PICKUP: "Retiro en el local" } as const;

export async function SalesTab({ merchantId, query, toolbar }: TabProps) {
  const r = await merchantCall(
    (api) => api.GET("/v1/merchants/{merchantId}/reports/sales", { params: { path: { merchantId }, query } }),
    { notFoundOn404: true },
  );
  const share = (n: number) => (r.totals.salesMinor > 0 ? n / r.totals.salesMinor : null);
  const lostCount = r.lost.rejected + r.lost.cancelled + r.lost.expired;

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Pedidos entregados o retirados, del día en que se completaron. Ventas = lo que suman los productos, antes de descuentos y sin envío.
      </p>

      <KpiRow>
        <Kpi label="Ventas" value={formatARS(r.totals.salesMinor)} current={r.totals.salesMinor} previous={r.previous.salesMinor} />
        <Kpi label="Pedidos completados" value={num(r.totals.orders)} current={r.totals.orders} previous={r.previous.orders} />
        <Kpi
          label="Ticket promedio"
          value={r.totals.averageTicketMinor === null ? "—" : formatARS(r.totals.averageTicketMinor)}
          current={r.totals.averageTicketMinor}
          previous={r.previous.averageTicketMinor}
        />
        <Kpi
          label="Pedidos perdidos"
          value={num(lostCount)}
          hint={r.lost.placed > 0 ? `${pct(lostCount / r.lost.placed)} de los ${num(r.lost.placed)} que llegaron` : "No llegaron pedidos"}
        />
      </KpiRow>

      <Section title="Ventas en el tiempo">
        <SalesChart days={r.days} />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Por medio de pago">
          <SortableTable
            rowKey="label"
            empty="Sin ventas en el período."
            columns={[
              { key: "label", label: "Medio", kind: "text" },
              { key: "orders", label: "Pedidos", kind: "number" },
              { key: "salesMinor", label: "Ventas", kind: "money" },
              { key: "share", label: "%", kind: "percent" },
            ]}
            rows={r.totals.orders === 0 ? [] : r.byPaymentMethod.map((p) => ({ label: PAYMENT_LABELS[p.method], orders: p.orders, salesMinor: p.salesMinor, share: share(p.salesMinor) }))}
          />
        </Section>

        <Section title="Envío o retiro">
          <SortableTable
            rowKey="label"
            empty="Sin ventas en el período."
            columns={[
              { key: "label", label: "Entrega", kind: "text" },
              { key: "orders", label: "Pedidos", kind: "number" },
              { key: "salesMinor", label: "Ventas", kind: "money" },
              { key: "share", label: "%", kind: "percent" },
            ]}
            rows={r.totals.orders === 0 ? [] : r.byFulfillment.map((f) => ({ label: FULFILLMENT_LABELS[f.type], orders: f.orders, salesMinor: f.salesMinor, share: share(f.salesMinor) }))}
          />
        </Section>
      </div>

      <Section title="Pedidos que no se completaron" description="De los pedidos que te llegaron en el período.">
        <SortableTable
          rowKey="label"
          empty="No llegaron pedidos en el período."
          columns={[
            { key: "label", label: "Motivo", kind: "text" },
            { key: "count", label: "Pedidos", kind: "number" },
            { key: "share", label: "% de los recibidos", kind: "percent" },
          ]}
          rows={
            r.lost.placed === 0
              ? []
              : [
                  { label: "Rechazados por vos", count: r.lost.rejected },
                  { label: "Cancelados", count: r.lost.cancelled },
                  { label: "Vencidos sin respuesta", count: r.lost.expired },
                ].map((x) => ({ ...x, share: x.count / r.lost.placed }))
          }
        />
      </Section>
    </>
  );
}
