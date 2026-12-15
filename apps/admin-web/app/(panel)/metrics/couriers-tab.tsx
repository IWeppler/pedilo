import { adminCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";
import { SortableTable } from "./sortable-table";

export async function CouriersTab({ query, toolbar }: TabProps) {
  const r = await adminCall((api) => api.GET("/v1/admin/reports/couriers", { params: { query } }));
  const t = r.totals;

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Cada hecho cuenta el día en que pasó: la aceptación, la cancelación o la entrega. Los tiempos son de los envíos entregados en el período.
      </p>

      <KpiRow>
        <Kpi label="Envíos entregados" value={num(t.delivered)} hint={`${num(t.activeCouriers)} repartidores con actividad`} />
        <Kpi label="Soltados después de aceptar" value={pct(t.accepted > 0 ? t.cancelled / t.accepted : null)} hint={`${num(t.cancelled)} de ${num(t.accepted)} aceptados`} />
        <Kpi label="Ofertas rechazadas" value={num(t.declined)} hint={`${num(t.failed)} entregas fallidas`} />
        <Kpi
          label="Calificación de los repartidores"
          value={r.rating.average === null ? "—" : `${num(r.rating.average)} ★`}
          hint={`${num(r.rating.count)} ${r.rating.count === 1 ? "calificación" : "calificaciones"} de clientes y comercios`}
        />
      </KpiRow>

      <Section title="Tiempos" description="Mediana y el 10% más lento (p90).">
        <SortableTable
          rowKey="label"
          empty="Sin datos."
          columns={[
            { key: "label", label: "Etapa", kind: "text" },
            { key: "median", label: "Mediana", kind: "minutes" },
            { key: "p90", label: "p90", kind: "minutes" },
            { key: "count", label: "Envíos", kind: "number" },
          ]}
          rows={[
            { label: "Hasta que un repartidor acepta la oferta", ...r.times.offerToAccept },
            { label: "De aceptado a retirado en el comercio", ...r.times.toPickup },
            { label: "Viaje, de retirado a entregado", ...r.times.trip },
          ].map((x) => ({ label: x.label, median: x.median, p90: x.p90, count: x.count }))}
        />
      </Section>

      <Section
        title="Por repartidor"
        description="Soltados = aceptó y después tocó «No puedo hacerlo». Rechazar ofertas no penaliza: muchas puede querer decir que la tarifa no le cierra."
      >
        <SortableTable
          rowKey="courierId"
          initialSort="delivered"
          empty="Sin actividad de repartidores en el período."
          columns={[
            { key: "name", label: "Repartidor", kind: "text" },
            { key: "delivered", label: "Entregados", kind: "number" },
            { key: "accepted", label: "Aceptados", kind: "number", className: "hidden sm:table-cell" },
            { key: "cancelRate", label: "Soltados", kind: "percent" },
            { key: "failed", label: "Fallidos", kind: "number", className: "hidden lg:table-cell" },
            { key: "declined", label: "Rechazos", kind: "number", className: "hidden lg:table-cell" },
            { key: "medianToPickupMinutes", label: "Hasta retirar", kind: "minutes", className: "hidden md:table-cell" },
            { key: "medianTripMinutes", label: "Viaje", kind: "minutes", className: "hidden md:table-cell" },
            { key: "rating", label: "★", kind: "number" },
            { key: "ratings", label: "Calif.", kind: "number", className: "hidden lg:table-cell" },
          ]}
          rows={r.byCourier.map(({ rating, ...c }) => ({ ...c, rating: rating.average, ratings: rating.count }))}
        />
      </Section>
    </>
  );
}
