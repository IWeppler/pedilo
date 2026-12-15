import { formatARS } from "@pedilo/domain";

import { adminCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";
import { SortableTable } from "./sortable-table";

export async function OperationsTab({ query, toolbar }: TabProps) {
  const r = await adminCall((api) => api.GET("/v1/admin/reports/operations", { params: { query } }));
  const o = r.outcomes;
  const share = (n: number) => (o.placed > 0 ? n / o.placed : null);

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Pedidos que llegaron a los comercios en el período, fechados ese día, terminen como terminen. Sirve para ver si una caída de ventas
        viene de la demanda o de cómo atienden los comercios.
      </p>

      <KpiRow>
        <Kpi label="Pedidos recibidos" value={num(o.placed)} hint={`${pct(share(o.completed))} se completaron`} />
        <Kpi label="Aceptados" value={pct(share(o.accepted))} hint={`${num(o.accepted)} de ${num(o.placed)}`} />
        <Kpi label="Con reclamo" value={pct(r.claims.rate)} hint={`${num(r.claims.orders)} de los completados`} />
        <Kpi
          label="Calificación de los comercios"
          value={r.ratings.average === null ? "—" : `${num(r.ratings.average)} ★`}
          hint={`${num(r.ratings.count)} ${r.ratings.count === 1 ? "calificación" : "calificaciones"}`}
        />
      </KpiRow>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Cómo terminaron" description="Estado actual de los pedidos recibidos.">
          <SortableTable
            rowKey="label"
            empty="No llegaron pedidos en el período."
            columns={[
              { key: "label", label: "Resultado", kind: "text" },
              { key: "count", label: "Pedidos", kind: "number" },
              { key: "share", label: "%", kind: "percent" },
            ]}
            rows={
              o.placed === 0
                ? []
                : [
                    { label: "Completados", count: o.completed },
                    { label: "Rechazados por el comercio", count: o.rejected },
                    { label: "Cancelados", count: o.cancelled },
                    { label: "Vencidos sin respuesta", count: o.expired },
                    { label: "Entrega fallida", count: o.deliveryFailed },
                    { label: "En curso", count: o.inProgress },
                  ].map((x) => ({ ...x, share: share(x.count) }))
            }
          />
        </Section>

        <Section title="Tiempos" description="Mediana y el 10% más lento (p90), en pedidos inmediatos. La aceptación incluye los programados. La espera del repartidor y el viaje son de los envíos por la app.">
          <SortableTable
            rowKey="label"
            empty="Sin datos."
            columns={[
              { key: "label", label: "Etapa", kind: "text" },
              { key: "median", label: "Mediana", kind: "minutes" },
              { key: "p90", label: "p90", kind: "minutes" },
              { key: "count", label: "Pedidos", kind: "number" },
            ]}
            rows={[
              { label: "Hasta que lo aceptan", ...r.times.acceptance },
              { label: "Preparación", ...r.times.preparation },
              { label: "Entrega (de listo a entregado)", ...r.times.delivery },
              { label: "· Espera del repartidor (de listo a retirado)", ...r.times.waitForCourier },
              { label: "· Viaje (de retirado a entregado)", ...r.times.trip },
              { label: "Total, de pedido a completado", ...r.times.total },
            ].map((t) => ({ label: t.label, median: t.median, p90: t.p90, count: t.count }))}
          />
        </Section>
      </div>

      <Section title="Inmediatos y programados">
        <SortableTable
          rowKey="kind"
          empty="No llegaron pedidos en el período."
          columns={[
            { key: "kind", label: "Tipo", kind: "text" },
            { key: "placed", label: "Recibidos", kind: "number" },
            { key: "completion", label: "Completados", kind: "percent" },
            { key: "lost", label: "Rechazados o cancelados", kind: "percent", className: "hidden sm:table-cell" },
            { key: "ticket", label: "Ticket prom.", kind: "text" },
          ]}
          rows={r.bySchedule.map((s) => ({
            kind: s.kind === "IMMEDIATE" ? "Lo antes posible" : "Programados",
            placed: s.placed,
            completion: s.placed > 0 ? s.completed / s.placed : null,
            lost: s.placed > 0 ? s.cancelledOrRejected / s.placed : null,
            ticket: s.averageTicketMinor === null ? "—" : formatARS(s.averageTicketMinor),
          }))}
        />
      </Section>

      <Section title="Por comercio" description="Perdidos = rechazados + cancelados + vencidos, sobre los recibidos. Tiempos en minutos (mediana).">
        <SortableTable
          rowKey="merchantId"
          initialSort="placed"
          empty="No llegaron pedidos en el período."
          columns={[
            { key: "name", label: "Comercio", kind: "text" },
            { key: "placed", label: "Recibidos", kind: "number" },
            { key: "acceptanceRate", label: "Aceptados", kind: "percent" },
            { key: "lostRate", label: "Perdidos", kind: "percent" },
            { key: "expired", label: "Vencidos", kind: "number", className: "hidden lg:table-cell" },
            { key: "medianAcceptanceMinutes", label: "Aceptación", kind: "minutes", className: "hidden md:table-cell" },
            { key: "medianPreparationMinutes", label: "Preparación", kind: "minutes", className: "hidden md:table-cell" },
            { key: "medianWaitForCourierMinutes", label: "Espera repartidor", kind: "minutes", className: "hidden xl:table-cell" },
            { key: "medianTotalMinutes", label: "Total", kind: "minutes", className: "hidden md:table-cell" },
            { key: "claims", label: "Reclamos", kind: "number", className: "hidden lg:table-cell" },
            { key: "averageRating", label: "★", kind: "number" },
          ]}
          rows={r.byMerchant}
        />
      </Section>
    </>
  );
}
