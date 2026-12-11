"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { setCardPaymentExempt } from "../actions";

/** Mercado Pago del comercio y la excepción para aparecer en la app sin él (ADR 0071). */
export function CardPaymentCard({
  merchantId,
  connected,
  exempt,
  required,
}: {
  merchantId: string;
  connected: boolean;
  exempt: boolean;
  required: boolean;
}) {
  const [state, action] = useActionState(setCardPaymentExempt.bind(null, merchantId, !exempt), initialFormState);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Mercado Pago
          <Badge variant={connected ? "secondary" : "outline"}>{connected ? "Conectado" : "Sin conectar"}</Badge>
          {!connected && required && !exempt && <Badge variant="destructive">No aparece en la app</Badge>}
          {exempt && <Badge variant="outline">Con excepción</Badge>}
        </CardTitle>
        <CardDescription>
          {connected
            ? "Sus clientes pueden pagar con tarjeta o con su cuenta de Mercado Pago."
            : "El comercio lo conecta desde su panel, en «Mi comercio». Mientras tanto sus clientes solo pagan en efectivo o por transferencia."}
        </CardDescription>
      </CardHeader>
      {!connected && (
        <CardContent>
          <form action={action} className="grid gap-2">
            {state.message && (
              <Alert variant="destructive">
                <AlertDescription>{state.message}</AlertDescription>
              </Alert>
            )}
            <div>
              <SubmitButton pendingText="Guardando…">
                {exempt ? "Quitar la excepción" : "Dejar que aparezca sin Mercado Pago"}
              </SubmitButton>
            </div>
            <p className="text-xs text-muted-foreground">
              {exempt
                ? required
                  ? "Si se la quitás, deja de aparecer en la app hasta que conecte Mercado Pago."
                  : "Hoy no se exige Mercado Pago, así que la excepción no cambia nada."
                : "Por ejemplo, mientras tramita su cuenta. Sus clientes pagan en efectivo o por transferencia."}
            </p>
          </form>
        </CardContent>
      )}
    </Card>
  );
}
