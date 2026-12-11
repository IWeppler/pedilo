"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { setRequireCardPayment } from "./actions";

/**
 * Exigir Mercado Pago para aparecer en la app (ADR 0071). `hidden` son los comercios aprobados que
 * quedarían (o quedaron) fuera: sin Mercado Pago conectado y sin excepción.
 */
export function ListingRule({ required, hidden }: { required: boolean; hidden: number }) {
  const [state, action] = useActionState(setRequireCardPayment.bind(null, !required), initialFormState);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Mercado Pago para aparecer en la app
          <Badge variant={required ? "default" : "outline"}>{required ? "Exigido" : "No exigido"}</Badge>
        </CardTitle>
        <CardDescription>
          Con esto activado, un comercio solo aparece en la app si conectó su cuenta de Mercado Pago, así sus clientes pueden pagar con
          tarjeta. Igual puede aceptar efectivo o transferencia. Desde cada comercio se puede hacer una excepción.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="grid gap-2">
          {state.message && (
            <Alert variant="destructive">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          )}
          <p className="text-sm text-muted-foreground">
            {hidden === 0
              ? "Todos los comercios aprobados tienen Mercado Pago o una excepción."
              : required
                ? `${hidden} comercio${hidden === 1 ? " no aparece" : "s no aparecen"} en la app por no tener Mercado Pago.`
                : `Si lo activás, ${hidden} comercio${hidden === 1 ? "" : "s"} sin Mercado Pago ${hidden === 1 ? "deja" : "dejan"} de aparecer en la app.`}
          </p>
          <div>
            <SubmitButton pendingText="Guardando…">
              {required ? "Dejar de exigirlo" : "Exigir Mercado Pago"}
            </SubmitButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
