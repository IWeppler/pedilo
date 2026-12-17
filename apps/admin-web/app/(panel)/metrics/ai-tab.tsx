import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";

import { AiSettingsForm } from "./ai-settings-form";
import { Kpi, KpiRow, num, Section, type TabProps } from "./parts";

const usd = new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const cost = (micros: number) => usd.format(micros / 1_000_000);

/** Uso de IA (ADR 0075): gasto del mes y cupo por comercio. Va por mes, no por el período de las otras pestañas. */
export async function AiTab({ query, month }: TabProps) {
  const [report, settings] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/ai/usage", { params: { query: month ? { month } : {} } })),
    adminCall((api) => api.GET("/v1/admin/ai/settings")),
  ]);
  return (
    <>
      <form action="/metrics" method="get" className="flex items-center gap-2">
        <input type="hidden" name="tab" value="ai" />
        {query.from && <input type="hidden" name="from" value={query.from} />}
        {query.to && <input type="hidden" name="to" value={query.to} />}
        {query.cityId && <input type="hidden" name="city" value={query.cityId} />}
        <Input name="month" type="month" aria-label="Mes" defaultValue={report.month} className="w-44" />
        <Button type="submit" variant="outline">
          Ver
        </Button>
      </form>

      <KpiRow>
        <Kpi label="Gasto del mes" value={cost(report.costMicros)} hint="En dólares" />
        <Kpi label="Lecturas de cartas" value={num(report.calls)} hint="Para cargar el menú desde una foto" />
        <Kpi label="Con error" value={num(report.failed)} hint="No se pudo leer la carta" />
        <Kpi label="Comercios que la usaron" value={num(report.byMerchant.length)} hint="En el mes" />
      </KpiRow>

      <Section title="Por comercio">
        {report.byMerchant.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nadie la usó en este mes.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Comercio</TableHead>
                <TableHead className="text-right">Lecturas</TableHead>
                <TableHead className="text-right">Con error</TableHead>
                <TableHead className="text-right max-md:hidden">Tokens de entrada</TableHead>
                <TableHead className="text-right max-md:hidden">Tokens de salida</TableHead>
                <TableHead className="text-right">Costo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.byMerchant.map((m) => (
                <TableRow key={m.merchantId}>
                  <TableCell>{m.merchantName}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(m.calls)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(m.failed)}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{num(m.inputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums max-md:hidden">{num(m.outputTokens)}</TableCell>
                  <TableCell className="text-right tabular-nums">{cost(m.costMicros)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section
        title="Cuánto puede usar cada comercio"
        description="Lecturas por comercio y por día. «Leer con más detalle» usa 3. Con 0, el botón no aparece en el panel del comercio."
      >
        <AiSettingsForm settings={settings} />
      </Section>
    </>
  );
}
