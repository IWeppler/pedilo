import { SortableTable } from "@/components/sortable-table";
import { merchantCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";

const monthFmt = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

export async function CustomersTab({ merchantId, query, toolbar }: TabProps) {
  const r = await merchantCall(
    (api) => api.GET("/v1/merchants/{merchantId}/reports/customers", { params: { path: { merchantId }, query } }),
    { notFoundOn404: true },
  );

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Clientes que te compraron (pedidos entregados o retirados). Solo cantidades: Pedilo no comparte los datos de cada cliente.
      </p>

      <KpiRow>
        <Kpi label="Clientes nuevos" value={num(r.newCustomers)} hint={`Te compraron por primera vez · ${num(r.activeCustomers)} clientes en total`} />
        <Kpi
          label="Clientes recurrentes"
          value={num(r.returningCustomers)}
          hint={r.activeCustomers > 0 ? `${pct(r.returningCustomers / r.activeCustomers)} ya te habían comprado antes` : "Ya te habían comprado antes"}
        />
        <Kpi label="Volvieron a comprar" value={num(r.repeatCustomers)} hint="Compraron 2 veces o más en el período" />
        <Kpi
          label="No volvieron"
          value={num(r.oneTimeCustomers)}
          hint={r.newCustomers > 0 ? `${pct(r.oneTimeCustomers / r.newCustomers)} de los nuevos compraron una sola vez` : "De los clientes nuevos, compraron una sola vez"}
        />
      </KpiRow>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="Frecuencia de compra"
          description={
            r.medianDaysBetweenOrders === null
              ? "Cuántos pedidos te hizo cada cliente en el período."
              : `Cuántos pedidos te hizo cada cliente. Los que vuelven, lo hacen cada ${num(r.medianDaysBetweenOrders)} días (mediana); ${num(r.ordersPerCustomer)} pedidos por cliente en promedio.`
          }
        >
          <SortableTable
            rowKey="label"
            empty="Sin clientes en el período."
            columns={[
              { key: "label", label: "Pedidos", kind: "text" },
              { key: "customers", label: "Clientes", kind: "number" },
              { key: "share", label: "% clientes", kind: "percent" },
            ]}
            rows={r.activeCustomers === 0 ? [] : r.frequency.map((f) => ({ ...f, share: f.customers / r.activeCustomers }))}
          />
        </Section>

        <Section title="Por mes" description="Clientes nuevos y totales de cada mes del período.">
          <SortableTable
            rowKey="month"
            empty="Sin pedidos en el período."
            columns={[
              { key: "monthLabel", label: "Mes", kind: "text" },
              { key: "newCustomers", label: "Nuevos", kind: "number" },
              { key: "activeCustomers", label: "Clientes", kind: "number" },
              { key: "orders", label: "Pedidos", kind: "number" },
            ]}
            rows={r.months.map((m) => ({ ...m, monthLabel: monthLabel(m.month) }))}
          />
        </Section>
      </div>

      <Section
        title="¿Vuelven a comprarte?"
        description="Clientes agrupados por el mes de su primera compra: qué parte volvió a comprarte dentro de los 30, 60 o 90 días. Para ver 60 y 90 días, elegí un período más largo (por ejemplo, «Últimos 12 meses»)."
      >
        <SortableTable
          rowKey="month"
          empty="Nadie te compró por primera vez en el período."
          columns={[
            { key: "monthLabel", label: "Primera compra", kind: "text" },
            { key: "customers", label: "Clientes", kind: "number" },
            { key: "r30", label: "30 días", kind: "percent" },
            { key: "r60", label: "60 días", kind: "percent" },
            { key: "r90", label: "90 días", kind: "percent" },
          ]}
          rows={r.cohorts.map((c) => ({
            month: c.month,
            monthLabel: monthLabel(c.month),
            customers: c.customers,
            r30: c.retention.find((x) => x.days === 30)?.rate ?? null,
            r60: c.retention.find((x) => x.days === 60)?.rate ?? null,
            r90: c.retention.find((x) => x.days === 90)?.rate ?? null,
          }))}
        />
      </Section>
    </>
  );
}
