"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Badge } from "@/components/ui/badge";

import { setRequireCardPayment } from "./actions";

/**
 * Exigir Mercado Pago para aparecer en la app (ADR 0071). `hidden` son los comercios aprobados que
 * quedarían (o quedaron) fuera: sin Mercado Pago conectado y sin excepción.
 */
export function ListingRule({ required, hidden }: { required: boolean; hidden: number }) {
  const [state, action] = useActionState(setRequireCardPayment.bind(null, !required), initialFormState);
  return (
    <form action={action} className="grid gap-2">
      <h3 className="flex flex-wrap items-center gap-2 font-medium">
        Mercado Pago para aparecer en la app
        <Badge variant={required ? "default" : "outline"}>{required ? "Exigido" : "No exigido"}</Badge>
      </h3>
      <p className="text-muted-foreground">
        Si lo exigís, un comercio solo aparece en la app cuando conecta su cuenta, así sus clientes pueden pagar con tarjeta. Podés hacer una excepción desde la
        ficha de cada uno.
      </p>
      <p>
        {hidden === 0
          ? "Todos los comercios aprobados tienen Mercado Pago o una excepción."
          : required
            ? `${hidden} ${hidden === 1 ? "comercio no aparece" : "comercios no aparecen"} en la app por no tener Mercado Pago.`
            : `Si lo exigís, ${hidden} ${hidden === 1 ? "comercio deja" : "comercios dejan"} de aparecer en la app.`}
      </p>
      <div>
        <SubmitButton pendingText="Guardando…">{required ? "Dejar de exigirlo" : "Exigir Mercado Pago"}</SubmitButton>
      </div>
      {state.message && (
        <p role="alert" className="text-destructive">
          {state.message}
        </p>
      )}
    </form>
  );
}
