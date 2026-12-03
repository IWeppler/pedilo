import { adminCall } from "@/lib/api";

import { Heatmap } from "./heatmap";
import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";
import { SortableTable } from "./sortable-table";

const monthFmt = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

export async function CustomersTab({ query, toolbar }: TabProps) {
  const r = await adminCall((api) => api.GET("/v1/admin/reports/customers", { params: { query } }));

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Pedidos completados, fechados el día en que se completaron. Un cliente es una cuenta; los pedidos de invitados se agrupan por teléfono.
      </p>

      <KpiRow>
        <Kpi label="Clientes activos" value={num(r.activeCustomers)} hint="Compraron al menos una vez en el período" />
        <Kpi label="Clientes nuevos" value={num(r.newCustomers)} hint="Su primera compra fue en el período" />
        <Kpi
          label="Clientes recurrentes"
          value={num(r.returningCustomers)}
          hint={r.activeCustomers > 0 ? `${pct(r.returningCustomers / r.activeCustomers)} de los activos ya habían comprado antes` : "Ya habían comprado antes"}
        />
        <Kpi
          label="Pedidos por cliente"
          value={num(r.ordersPerCustomer)}
          hint={r.medianDaysBetweenOrders === null ? "Nadie repitió en el período" : `Vuelven a pedir cada ${num(r.medianDaysBetweenOrders)} días (mediana)`}
        />
      </KpiRow>

      <Section
        title="Retención"
        description="Clientes agrupados por el mes de su primera compra. De los que ya cumplieron el plazo, qué parte volvió a comprar dentro de los 30, 60 o 90 días. Para ver los 60 y 90 días, elegí un período que empiece hace más de 2 o 3 meses."
      >
        <SortableTable
          rowKey="month"
          empty="Nadie hizo su primera compra en el período."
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

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Por mes" description="Clientes nuevos y activos de cada mes del período.">
          <SortableTable
            rowKey="month"
            empty="Sin pedidos en el período."
            columns={[
              { key: "monthLabel", label: "Mes", kind: "text" },
              { key: "newCustomers", label: "Nuevos", kind: "number" },
              { key: "activeCustomers", label: "Activos", kind: "number" },
              { key: "orders", label: "Pedidos", kind: "number" },
            ]}
            rows={r.months.map((m) => ({ ...m, monthLabel: monthLabel(m.month) }))}
          />
        </Section>

        <Section title="Frecuencia de compra" description="Cuántos pedidos hizo cada cliente en el período.">
          <SortableTable
            rowKey="label"
            empty="Sin clientes en el período."
            columns={[
              { key: "label", label: "Pedidos", kind: "text" },
              { key: "customers", label: "Clientes", kind: "number" },
              { key: "share", label: "% clientes", kind: "percent" },
            ]}
            rows={r.frequency.map((f) => ({
              ...f,
              share: r.activeCustomers > 0 ? f.customers / r.activeCustomers : null,
            }))}
          />
        </Section>
      </div>

      <Section title="Días y horarios" description="Pedidos completados según el día y la hora en que se hicieron.">
        <Heatmap cells={r.heatmap} />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Rubros más consumidos" description="Pedidos por cliente: qué tan seguido vuelven a cada rubro.">
          <SortableTable
            rowKey="name"
            initialSort="orders"
            empty="Sin pedidos en el período."
            columns={[
              { key: "name", label: "Rubro", kind: "text" },
              { key: "customers", label: "Clientes", kind: "number" },
              { key: "orders", label: "Pedidos", kind: "number" },
              { key: "ordersPerCustomer", label: "Pedidos/cliente", kind: "number" },
            ]}
            rows={r.byCategory}
          />
        </Section>

        <Section title="Con cuenta e invitados" description="Desde ADR 0026 solo se pide con cuenta; los invitados son pedidos anteriores.">
          <SortableTable
            rowKey="kind"
            empty="Sin pedidos en el período."
            columns={[
              { key: "kind", label: "Tipo", kind: "text" },
              { key: "customers", label: "Clientes", kind: "number" },
              { key: "orders", label: "Pedidos", kind: "number" },
            ]}
            rows={[
              { kind: "Con cuenta", ...r.registered },
              { kind: "Invitados", ...r.guests },
            ]}
          />
        </Section>
      </div>
    </>
  );
}
