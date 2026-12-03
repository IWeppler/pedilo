import { BarChart } from "@/components/bar-chart";
import { Heatmap } from "@/components/heatmap";
import { merchantCall } from "@/lib/api";

import { Section, type TabProps } from "./parts";

const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** Días y horarios: de los pedidos completados, según cuándo se hicieron. */
export async function DemandTab({ merchantId, query, toolbar }: TabProps) {
  const r = await merchantCall(
    (api) => api.GET("/v1/merchants/{merchantId}/reports/customers", { params: { path: { merchantId }, query } }),
    { notFoundOn404: true },
  );
  const byWeekday = WEEKDAYS.map((name, i) => r.heatmap.filter((c) => c.weekday === i + 1).reduce((s, c) => s + c.orders, 0));
  const byHour = Array.from({ length: 24 }, (_, h) => r.heatmap.filter((c) => c.hour === h).reduce((s, c) => s + c.orders, 0));
  const plural = (n: number) => (n === 1 ? "1 pedido" : `${n} pedidos`);

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">Pedidos entregados o retirados, según el día y la hora en que se hicieron. Sirve para organizar el personal y el stock.</p>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Pedidos por día de la semana">
          <BarChart
            kind="count"
            ariaLabel="Pedidos por día de la semana"
            bars={WEEKDAYS.map((name, i) => ({ key: name, label: name.slice(0, 3), value: byWeekday[i]!, detail: `${name}: ${plural(byWeekday[i]!)}` }))}
          />
        </Section>
        <Section title="Pedidos por hora">
          <BarChart
            kind="count"
            ariaLabel="Pedidos por hora del día"
            bars={byHour.map((n, h) => ({ key: String(h), label: `${h} h`, value: n, detail: `De ${h} a ${h + 1} h: ${plural(n)}` }))}
          />
        </Section>
      </div>

      <Section title="Día y hora" description="Cuanto más oscuro, más pedidos. Pasá el mouse por un casillero para ver el detalle.">
        <Heatmap cells={r.heatmap} />
      </Section>
    </>
  );
}
