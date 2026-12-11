"use client";

import type { MerchantDebt } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { formatDateTime, formatDay, formatMonth, initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { setPauseExempt } from "./billing-actions";

const STAGE_LABELS: Record<MerchantDebt["stage"], string> = {
  CURRENT: "Al día",
  NOTICE: "Pago pendiente",
  WARNING: "Por pausarse",
  PAUSED: "Mora de 10 días o más",
};

/** Lo que el comercio debe, la mora y la pausa automática (ADR 0068). */
export function DebtCard({ merchantId, debt }: { merchantId: string; debt: MerchantDebt }) {
  const [state, action] = useActionState(setPauseExempt.bind(null, merchantId, !debt.exempt), initialFormState);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Pagos y mora
          <Badge variant={debt.stage === "CURRENT" ? "secondary" : debt.stage === "NOTICE" ? "outline" : "destructive"}>
            {STAGE_LABELS[debt.stage]}
          </Badge>
          {debt.pausedAt && <Badge variant="destructive">No aparece en la app</Badge>}
          {debt.exempt && <Badge variant="outline">Eximido de la pausa</Badge>}
        </CardTitle>
        <CardDescription>
          Cuotas y liquidaciones sin pagar. El comercio paga desde su panel con Mercado Pago. El día 10 de mora se pausa solo y,
          al pagar, se reactiva.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm">
          Pendiente: <span className="text-lg font-semibold tabular-nums">{formatARS(debt.totalMinor)}</span>
          {debt.day > 0 && <span className="text-muted-foreground"> · día {debt.day} de mora</span>}
        </p>
        {debt.items.length > 0 && (
          <ul className="grid gap-1 text-sm">
            {debt.items.map((item) => (
              <li key={item.month ?? item.settlementId} className="flex justify-between gap-3">
                <span className="text-muted-foreground">
                  {item.month ? `Cuota de ${formatMonth(item.month)}` : `Liquidación que vence el ${formatDay(item.startsAt)}`}
                </span>
                <span className="tabular-nums">{formatARS(item.outstandingMinor)}</span>
              </li>
            ))}
          </ul>
        )}
        {debt.pausedAt && <p className="text-sm text-muted-foreground">Pausado desde {formatDateTime(debt.pausedAt)}.</p>}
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
