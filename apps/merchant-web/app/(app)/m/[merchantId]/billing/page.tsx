import { formatARS, SETTLEMENT_STATUS_LABELS } from "@pedilo/domain";
import { COMMISSION_ENTRY_LABELS, formatDateTime, formatDay, formatMonth } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { SubmitButton } from "@/components/submit-button";
import { TableSkeleton } from "@/components/table-skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { merchantCall } from "@/lib/api";

import { payDebt } from "../actions";

type Props = PageProps<"/m/[merchantId]/billing">;

export default function BillingPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<TableSkeleton rows={6} />}>
      <Billing params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Billing({ params, searchParams }: { params: Props["params"]; searchParams: Props["searchParams"] }) {
  const { merchantId } = await params;
  const { pago } = await searchParams;
  const [b, subscription, debt] = await Promise.all([
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/billing", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    merchantCall((api) => api.GET("/v1/merchants/{merchantId}/subscription", { params: { path: { merchantId } } }), { notFoundOn404: true }),
    merchantCall(
      (api) => api.GET("/v1/merchants/{merchantId}/debt", { params: { path: { merchantId }, query: { sync: "true" } } }),
      { notFoundOn404: true },
    ),
  ]);
  const weekOf = new Map(b.settlements.map((s) => [s.id, s.periodEnd]));
  const returned = typeof pago === "string" ? pago : null;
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

      {returned === "error" && (
        <Alert variant="destructive">
          <AlertDescription>No se pudo abrir el pago. Probá de nuevo en unos minutos.</AlertDescription>
        </Alert>
      )}
      {returned && returned !== "error" && (
        <Alert>
          <AlertDescription>
            {debt.totalMinor === 0
              ? "Recibimos tu pago. ¡Gracias!"
              : "Si ya pagaste, Mercado Pago puede tardar unos minutos en confirmarlo. Volvé a entrar en un rato."}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Pendiente de pago</CardTitle>
          <CardDescription>La cuota del mes y las liquidaciones, en un solo pago. Se salda primero lo más viejo.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {debt.totalMinor === 0 ? (
            <p className="text-sm text-muted-foreground">Estás al día.</p>
          ) : (
            <>
              <p className="text-3xl font-semibold tabular-nums">{formatARS(debt.totalMinor)}</p>
              <ul className="grid gap-1 text-sm">
                {debt.items.map((item) => (
                  <li key={item.month ?? item.settlementId} className="flex justify-between gap-3">
                    <span className="text-muted-foreground">
                      {item.month ? (
                        `Cuota de ${formatMonth(item.month)}`
                      ) : (
                        <Link href={`/m/${merchantId}/billing/settlements/${item.settlementId}`} className="underline underline-offset-2">
                          Liquidación hasta el {formatDay(weekOf.get(item.settlementId!) ?? item.startsAt)}
                        </Link>
                      )}
                    </span>
                    <span className="tabular-nums">{formatARS(item.outstandingMinor)}</span>
                  </li>
                ))}
              </ul>
              {debt.checkoutAvailable ? (
                <form action={payDebt.bind(null, merchantId)}>
                  <SubmitButton pendingText="Abriendo Mercado Pago…">Pagar {formatARS(debt.totalMinor)} con Mercado Pago</SubmitButton>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">Por ahora el pago se coordina con el equipo de VoyYa.</p>
              )}
            </>
          )}
        </CardContent>
      </Card>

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
