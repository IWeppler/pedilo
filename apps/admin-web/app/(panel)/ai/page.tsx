import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";

import { AiSettingsForm } from "./settings-form";

const usd = new Intl.NumberFormat("es-AR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const int = new Intl.NumberFormat("es-AR");
const cost = (micros: number) => usd.format(micros / 1_000_000);

/** Uso de IA (ADR 0075): cupo por comercio y gasto del mes. */
export default function AiPage({ searchParams }: PageProps<"/ai">) {
  return (
    <>
      <PageHeader title="Uso de IA" description="Cuánto puede usar cada comercio y cuánto se gastó." />
      <Card>
        <CardContent className="grid gap-3">
          <h2 className="font-medium">Cargar el menú desde la carta</h2>
          <p className="text-sm text-muted-foreground">
            Lecturas por comercio y por día. «Leer con más detalle» usa 3. Con 0, el botón no aparece en el panel del comercio.
          </p>
          <Suspense fallback={<TableSkeleton rows={1} />}>
            <Settings />
          </Suspense>
        </CardContent>
      </Card>
      <Card className="mt-4">
        <CardContent className="grid gap-3">
          <Suspense fallback={<TableSkeleton rows={4} />}>
            <Usage searchParams={searchParams} />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function Settings() {
  return <AiSettingsForm settings={await adminCall((api) => api.GET("/v1/admin/ai/settings"))} />;
}

async function Usage({ searchParams }: Pick<PageProps<"/ai">, "searchParams">) {
  const { month: raw } = await searchParams;
  const month = typeof raw === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : undefined;
  const report = await adminCall((api) => api.GET("/v1/admin/ai/usage", { params: { query: month ? { month } : {} } }));
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-medium">Gasto del mes</h2>
          <p className="text-2xl font-semibold tabular-nums">{cost(report.costMicros)}</p>
          <p className="text-sm text-muted-foreground">
            {int.format(report.calls)} {report.calls === 1 ? "lectura" : "lecturas"}
            {report.failed > 0 && `, ${int.format(report.failed)} con error`}
          </p>
        </div>
        <form action="/ai" method="get" className="flex items-end gap-2">
          <label className="grid gap-1 text-sm">
            Mes
            <Input name="month" type="month" defaultValue={report.month} />
          </label>
          <Button type="submit" variant="outline">
            Ver
          </Button>
        </form>
      </div>
      {report.byMerchant.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nadie la usó en este mes.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Comercio</TableHead>
              <TableHead className="text-right">Lecturas</TableHead>
              <TableHead className="text-right">Con error</TableHead>
              <TableHead className="text-right">Tokens de entrada</TableHead>
              <TableHead className="text-right">Tokens de salida</TableHead>
              <TableHead className="text-right">Costo</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.byMerchant.map((m) => (
              <TableRow key={m.merchantId}>
                <TableCell>{m.merchantName}</TableCell>
                <TableCell className="text-right tabular-nums">{int.format(m.calls)}</TableCell>
                <TableCell className="text-right tabular-nums">{int.format(m.failed)}</TableCell>
                <TableCell className="text-right tabular-nums">{int.format(m.inputTokens)}</TableCell>
                <TableCell className="text-right tabular-nums">{int.format(m.outputTokens)}</TableCell>
                <TableCell className="text-right tabular-nums">{cost(m.costMicros)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
