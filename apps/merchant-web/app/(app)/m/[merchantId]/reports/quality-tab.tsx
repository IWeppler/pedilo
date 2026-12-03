import { SortableTable } from "@/components/sortable-table";
import { merchantCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";

const minutes = (v: number | null) => (v === null ? "—" : `${num(v)} min`);

export async function QualityTab({ merchantId, query, toolbar }: TabProps) {
  const r = await merchantCall(
    (api) => api.GET("/v1/merchants/{merchantId}/reports/quality", { params: { path: { merchantId }, query } }),
    { notFoundOn404: true },
  );
  const o = r.outcomes;
  const share = (n: number) => (o.placed > 0 ? n / o.placed : null);

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Todos los pedidos que te llegaron en el período, terminen como terminen. Los tiempos son la mediana: la mitad de los pedidos tardó menos.
      </p>

      <KpiRow>
        <Kpi label="Aceptados" value={pct(share(o.accepted))} hint={`${num(o.accepted)} de ${num(o.placed)} pedidos recibidos`} />
        <Kpi label="Tiempo hasta aceptar" value={minutes(r.times.acceptance.median)} hint={`El 10% más lento: ${minutes(r.times.acceptance.p90)}`} />
        <Kpi label="Tiempo de preparación" value={minutes(r.times.preparation.median)} hint="De aceptado a listo, en pedidos para ya" />
        <Kpi
          label="Calificación"
          value={r.ratings.average === null ? "—" : `${num(r.ratings.average)} ★`}
          hint={`${num(r.ratings.count)} ${r.ratings.count === 1 ? "calificación" : "calificaciones"}`}
        />
      </KpiRow>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Cómo terminaron los pedidos">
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
                    { label: "Rechazados", count: o.rejected },
                    { label: "Cancelados", count: o.cancelled },
                    { label: "Vencidos sin respuesta", count: o.expired },
                    { label: "Entrega fallida", count: o.deliveryFailed },
                    { label: "En curso", count: o.inProgress },
                  ].map((x) => ({ ...x, share: share(x.count) }))
            }
          />
        </Section>

        <Section title="Tiempos" description="Mediana y el 10% más lento. Salvo la aceptación, solo pedidos para ya (no los programados).">
          <SortableTable
            rowKey="label"
            empty="Sin datos."
            columns={[
              { key: "label", label: "Etapa", kind: "text" },
              { key: "median", label: "Mediana", kind: "minutes" },
              { key: "p90", label: "10% más lento", kind: "minutes" },
            ]}
            rows={[
              { label: "Hasta que lo aceptás", ...r.times.acceptance },
              { label: "Preparación", ...r.times.preparation },
              { label: "Entrega (de listo a entregado)", ...r.times.delivery },
              { label: "Total, de pedido a completado", ...r.times.total },
            ].map((t) => ({ label: t.label, median: t.median, p90: t.p90 }))}
          />
        </Section>
      </div>

      <Section title="Reclamos">
        <p className="text-sm">
          {r.claims.orders === 0
            ? "No recibiste reclamos en los pedidos del período."
            : `${num(r.claims.orders)} ${r.claims.orders === 1 ? "pedido tuvo" : "pedidos tuvieron"} reclamo: ${pct(r.claims.rate)} de los completados.`}
        </p>
      </Section>
    </>
  );
}
