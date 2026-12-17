import { randomUUID } from "node:crypto";

import type { MerchantBilling, MerchantSubscription } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { formatDateTime, formatMonth } from "@pedilo/web-utils";
import Link from "next/link";

import { SettlementBadge } from "@/components/settlement-badge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";

import { FEE_STATUS } from "../situation";
import { BillingCard } from "./billing-card";
import { DebtCard } from "./debt-card";
import { AgreementForm } from "./subscription-forms";

/** Todo lo que el comercio paga y debe. `active`: aprobado o suspendido; antes no hay cuota ni mora. */
export async function AccountTab({ merchantId, active }: { merchantId: string; active: boolean }) {
  const path = { params: { path: { merchantId } } };
  const [billing, debt, subscription] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/merchants/{merchantId}/billing", path)),
    adminCall((api) => api.GET("/v1/admin/merchants/{merchantId}/debt", path)),
    adminCall((api) => api.GET("/v1/admin/merchants/{merchantId}/subscription", path)),
  ]);
  return (
    <>
      {active && <DebtCard merchantId={merchantId} debt={debt} paymentIds={debt.items.map(() => randomUUID())} />}
      {active && <FeeCard merchantId={merchantId} subscription={subscription} />}
      {billing.settlements.length > 0 && <Settlements merchantId={merchantId} settlements={billing.settlements} />}
      <BillingCard merchantId={merchantId} billing={billing} />
    </>
  );
}

function FeeCard({ merchantId, subscription: s }: { merchantId: string; subscription: MerchantSubscription }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Cuota mensual</h2>
        </CardTitle>
        <CardDescription>
          {s.enrolled
            ? `Desde el mes que viene paga ${formatARS(s.nextAmountMinor ?? s.defaultAmountMinor)}.`
            : `Todavía no paga cuota. La tarifa general es ${formatARS(s.defaultAmountMinor)} por mes.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-[1fr_16rem]">
        {s.months.length > 0 ? (
          <ul className="divide-y text-sm">
            {s.months.map((m) => (
              <li key={m.month} className="grid gap-1 py-2.5 first:pt-0">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="first-letter:uppercase">{formatMonth(m.month)}</span>
                    <Badge variant={m.status === "OVERDUE" ? "destructive" : m.status === "PAID" ? "secondary" : "outline"}>{FEE_STATUS[m.status]}</Badge>
                  </span>
                  <span className="tabular-nums">{formatARS(m.amountMinor ?? 0)}</span>
                </div>
                {m.payments.map((p) => (
                  <p key={p.id} className="text-xs break-words text-muted-foreground">
                    Pagó {formatARS(p.amountMinor)} el {formatDateTime(p.createdAt)}
                    {p.reference && ` · ${p.reference}`}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Sin cuotas todavía.</p>
        )}
        <AgreementForm merchantId={merchantId} enrolled={s.enrolled} nextAmountMinor={s.nextAmountMinor} defaultAmountMinor={s.defaultAmountMinor} />
      </CardContent>
    </Card>
  );
}

function Settlements({ merchantId, settlements }: { merchantId: string; settlements: MerchantBilling["settlements"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Liquidaciones semanales</h2>
        </CardTitle>
        <CardDescription>Tarifas de servicio que cobró en efectivo o transferencia, publicidad y ajustes.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Corte</TableHead>
              <TableHead className="max-sm:hidden">Vence</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right max-sm:hidden">Falta pagar</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {settlements.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Link href={`/merchants/${merchantId}/settlements/${s.id}`} className="font-medium underline underline-offset-4">
                    {formatDateTime(s.periodEnd)}
                  </Link>
                </TableCell>
                <TableCell className="max-sm:hidden">{formatDateTime(s.dueAt)}</TableCell>
                <TableCell>
                  <SettlementBadge status={s.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatARS(s.totalMinor)}</TableCell>
                <TableCell className="text-right tabular-nums max-sm:hidden">{formatARS(s.outstandingMinor)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
