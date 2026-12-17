"use client";

import type { MerchantDebt } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { formatDateTime, formatDay, formatMonth, initialFormState } from "@pedilo/web-utils";
import Link from "next/link";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { setPauseExempt } from "./billing-actions";
import { SubscriptionPaymentForm } from "./subscription-forms";

const STAGE_LABELS: Record<MerchantDebt["stage"], string> = {
  CURRENT: "Al día",
  NOTICE: "Pago pendiente",
  WARNING: "Por pausarse",
  PAUSED: "Mora de 10 días o más",
};

/** Lo que el comercio debe, la mora y la pausa automática (ADR 0068). */
export function DebtCard({ merchantId, debt, paymentIds }: { merchantId: string; debt: MerchantDebt; paymentIds: string[] }) {
  const [state, action] = useActionState(setPauseExempt.bind(null, merchantId, !debt.exempt), initialFormState);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <h2>Lo que debe</h2>
          <Badge variant={debt.stage === "CURRENT" ? "secondary" : debt.stage === "NOTICE" ? "outline" : "destructive"}>
            {STAGE_LABELS[debt.stage]}
          </Badge>
          {debt.pausedAt && <Badge variant="destructive">No aparece en la app</Badge>}
          {debt.exempt && <Badge variant="outline">Eximido de la pausa</Badge>}
        </CardTitle>
        <CardDescription>
          El comercio paga desde su panel con Mercado Pago; si te paga de otra forma, registralo acá. El día 10 de mora se pausa solo y, al pagar, se
          reactiva.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm">
          <span className="text-2xl font-semibold tabular-nums">{formatARS(debt.totalMinor)}</span>
          {debt.day > 0 && <span className="text-muted-foreground"> · día {debt.day} de mora</span>}
        </p>
        {debt.items.length > 0 && (
          <ul className="divide-y text-sm">
            {debt.items.map((item, i) => (
              <li key={item.month ?? item.settlementId} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 py-2.5">
                <span>
                  {item.month ? `Cuota de ${formatMonth(item.month)}` : `Liquidación que vence el ${formatDay(item.startsAt)}`}
                </span>
                <span className="tabular-nums">{formatARS(item.outstandingMinor)}</span>
                {item.month ? (
                  <details className="col-span-2">
                    <summary className="w-fit cursor-pointer underline underline-offset-4 max-sm:py-2">Registrar pago</summary>
                    <div className="py-3">
                      <SubscriptionPaymentForm merchantId={merchantId} month={item.month} paymentId={paymentIds[i]!} outstandingMinor={item.outstandingMinor} />
                    </div>
                  </details>
                ) : (
                  <Link href={`/merchants/${merchantId}/settlements/${item.settlementId}`} className="w-fit underline underline-offset-4 max-sm:py-2">
                    Ver y registrar pago
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
        {debt.pausedAt && <p className="text-sm text-muted-foreground">Pausado desde {formatDateTime(debt.pausedAt)}</p>}
        {!debt.pausedAt && debt.pauseAt && !debt.exempt && debt.stage !== "PAUSED" && (
          <p className="text-sm text-muted-foreground">Si no paga, se pausa el {formatDay(debt.pauseAt)}.</p>
        )}
        <form action={action} className="grid gap-2">
          {state.message && (
            <Alert variant="destructive">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          )}
          <div>
            <SubmitButton pendingText="Guardando…">
              {debt.exempt ? "Quitar la exención" : "Eximir de la pausa"}
            </SubmitButton>
          </div>
          <p className="text-xs text-muted-foreground">
            {debt.exempt
              ? "Si tiene mora de 10 días o más, se pausa enseguida."
              : "Sigue viendo los avisos de pago, pero no se pausa. Por ejemplo, mientras se arregla un pago a mano."}
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
