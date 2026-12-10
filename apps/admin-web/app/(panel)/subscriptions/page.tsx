import { randomUUID } from "node:crypto";
import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { NativeSelect } from "@/components/native-select";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";

import { AgreementForm, SubscriptionPaymentForm } from "./forms";

const STATUS = {
  NOT_ENROLLED: "Sin alta",
  PENDING: "Pendiente",
  PARTIALLY_PAID: "Pago parcial",
  PAID: "Al día para el mes",
  OVERDUE: "Mes vencido",
} as const;

export default function SubscriptionsPage({ searchParams }: PageProps<"/subscriptions">) {
  return (
    <>
      <PageHeader title="Suscripciones" description="Acuerdos, pagos mensuales y saldo vencido por comercio." />
      <Suspense fallback={<TableSkeleton />}>
        <Subscriptions searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Subscriptions({ searchParams }: Pick<PageProps<"/subscriptions">, "searchParams">) {
  const params = await searchParams;
  const month = typeof params.month === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const category = typeof params.category === "string" ? params.category : "";
  const status = typeof params.status === "string" ? params.status : "";
  const name = typeof params.name === "string" ? params.name.trim() : "";
  const data = await adminCall((api) => api.GET("/v1/admin/subscriptions", {
    params: { query: month ? { month } : {} },
  }));
  const categories = [...new Map(data.merchants.map((m) => [m.categoryId, m.categoryName])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "es"));
  const filtered = data.merchants.filter((m) =>
    (!category || m.categoryId === category) &&
    (!status || (status === "IN_ARREARS" ? m.overdueMinor > 0 : m.status === status)) &&
    m.name.toLocaleLowerCase("es").includes(name.toLocaleLowerCase("es")),
  );
  return (
    <Card>
      <CardContent className="grid gap-4">
        <form action="/subscriptions" method="get" className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Mes<Input name="month" type="month" max={data.currentMonth} defaultValue={data.month} /></label>
          <label className="grid gap-1 text-sm">Rubro
            <NativeSelect name="category" defaultValue={category}>
              <option value="">Todos</option>
              {categories.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-sm">Estado
            <NativeSelect name="status" defaultValue={status}>
              <option value="">Todos</option>
              <option value="IN_ARREARS">En mora en algún mes</option>
              {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-sm">Comercio<Input name="name" defaultValue={name} /></label>
          <Button type="submit">Filtrar</Button>
        </form>
        <p className="text-sm text-muted-foreground">Tarifa general de {formatARS(data.defaultAmountMinor)} mensuales. El saldo de cada mes vence al terminar ese mes.</p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Comercio</TableHead><TableHead>Importe del mes</TableHead><TableHead>Pago registrado</TableHead>
              <TableHead>Estado</TableHead><TableHead>Mora acumulada</TableHead><TableHead>Gestión</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((m) => (
              <TableRow key={m.id}>
                <TableCell>
                  <Link className="font-medium underline underline-offset-2" href={`/merchants/${m.id}`}>{m.name}</Link>
                  <p className="text-xs text-muted-foreground">{m.categoryName}</p>
                </TableCell>
                <TableCell>{m.amountMinor === null ? "—" : formatARS(m.amountMinor)}</TableCell>
                <TableCell>{formatARS(m.paidMinor)}</TableCell>
                <TableCell><Badge variant={m.status === "OVERDUE" ? "destructive" : "outline"}>{STATUS[m.status]}</Badge></TableCell>
                <TableCell>{formatARS(m.overdueMinor)}</TableCell>
                <TableCell className="w-72 whitespace-normal align-top">
                  <details>
                    <summary className="cursor-pointer underline underline-offset-2">Ver opciones</summary>
                    <div className="mt-3 grid gap-4">
                      <AgreementForm merchantId={m.id} enrolled={m.enrolled} nextAmountMinor={m.nextAmountMinor} defaultAmountMinor={data.defaultAmountMinor} />
                      {m.outstandingMinor > 0 && (
                        <SubscriptionPaymentForm merchantId={m.id} month={data.month}
                          paymentId={randomUUID()} outstandingMinor={m.outstandingMinor} />
                      )}
                      {m.payments.length > 0 && (
                        <ul className="grid gap-1 text-xs text-muted-foreground">
                          {m.payments.map((p) => (
                            <li key={p.id}>{formatARS(p.amountMinor)} · {formatDateTime(p.createdAt)}{p.reference && ` · ${p.reference}`}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </details>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {filtered.length === 0 && <p className="text-sm text-muted-foreground">No hay comercios para estos filtros.</p>}
      </CardContent>
    </Card>
  );
}
