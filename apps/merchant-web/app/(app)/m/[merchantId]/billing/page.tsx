import { formatARS, SETTLEMENT_STATUS_LABELS } from "@pedilo/domain";
import { COMMISSION_ENTRY_LABELS, formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { merchantCall } from "@/lib/api";

type Props = PageProps<"/m/[merchantId]/billing">;

export default function BillingPage({ params }: Props) {
  return (
    <Suspense fallback={<TableSkeleton rows={6} />}>
      <Billing params={params} />
    </Suspense>
  );
}

async function Billing({ params }: { params: Props["params"] }) {
  const { merchantId } = await params;
  const [b, subscription] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/billing", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/subscription", { params: { path: { merchantId } } }), { notFoundOn404: true }),
  ]);
  return (
    <>
      <PageHeader
        title="Suscripción y liquidaciones"
        description="Consultá tu suscripción y los cargos cobrados por cuenta de VoyYa."
        actions={
          <Link href={`/m/${merchantId}`} className={buttonVariants({ variant: "outline" })}>
            Volver a Mi comercio
          </Link>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Suscripción VoyYa</CardTitle>
          </CardHeader>
          <CardContent>
            {subscription.amountMinor === null ? (
              <p className="text-sm text-muted-foreground">Tu suscripción todavía no está activa.</p>
            ) : (
              <>
                <p className="text-3xl font-semibold tabular-nums">{formatARS(subscription.amountMinor)}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {subscription.outstandingMinor === 0 ? "Mes al día" : `Pendiente este mes: ${formatARS(subscription.outstandingMinor)}`}
                </p>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Saldo a rendir</CardTitle>
            <CardDescription>Movimientos de tu cuenta menos las transferencias registradas.</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold tabular-nums">{formatARS(b.balanceMinor)}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {formatARS(b.unsettledMinor)} pendientes de liquidar. Los cargos de servicio se incluyen en el corte semanal al acumular $10.000.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Liquidaciones</CardTitle>
          <CardDescription>El corte semanal se hace cada lunes a las 8.</CardDescription>
        </CardHeader>
        <CardContent>
          {b.settlements.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay liquidaciones.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Semana hasta</th>
                  <th className="py-2 pr-3 font-medium">Vence</th>
                  <th className="py-2 pr-3 font-medium">Estado</th>
                  <th className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 text-right font-medium">Pendiente</th>
                </tr>
              </thead>
              <tbody>
                {b.settlements.map((s) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">
                      <Link href={`/m/${merchantId}/billing/settlements/${s.id}`} className="underline underline-offset-2">
                        {formatDateTime(s.periodEnd)}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">{formatDateTime(s.dueAt)}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={s.status === "OVERDUE" ? "destructive" : s.status === "PAID" ? "secondary" : "outline"}>
                        {SETTLEMENT_STATUS_LABELS[s.status]}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatARS(s.totalMinor)}</td>
                    <td className="py-2 text-right tabular-nums">{formatARS(s.outstandingMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Movimientos</CardTitle>
          <CardDescription>Últimos 100. Los movimientos no se editan: las correcciones son ajustes.</CardDescription>
        </CardHeader>
        <CardContent>
          {b.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay movimientos.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Fecha</th>
                  <th className="py-2 pr-3 font-medium">Concepto</th>
                  <th className="py-2 text-right font-medium">Monto</th>
                </tr>
              </thead>
              <tbody>
                {b.entries.map((e) => (
                  <tr key={e.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                    <td className="py-2 pr-3">
                      <span className="text-muted-foreground">{COMMISSION_ENTRY_LABELS[e.kind]} · </span>
                      {e.description}
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatARS(e.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
