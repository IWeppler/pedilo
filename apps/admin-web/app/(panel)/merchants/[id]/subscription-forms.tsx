"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";

import { recordFeePayment, saveSubscriptionTerms } from "./billing-actions";

const pesos = (minor: number) => (minor / 100).toFixed(2).replace(".", ",");

export function AgreementForm({ merchantId, enrolled, nextAmountMinor, defaultAmountMinor }: {
  merchantId: string; enrolled: boolean; nextAmountMinor: number | null; defaultAmountMinor: number;
}) {
  const [state, action] = useActionState(saveSubscriptionTerms.bind(null, merchantId), initialFormState);
  return (
    <form action={action} className="grid content-start gap-2 text-sm">
      <label className="grid gap-1">
        Importe mensual ($)
        <Input name="amount" inputMode="decimal" placeholder={pesos(defaultAmountMinor)}
          defaultValue={state.values?.amount ?? (nextAmountMinor === null || nextAmountMinor === defaultAmountMinor ? "" : pesos(nextAmountMinor))} />
      </label>
      <p className="text-xs text-muted-foreground">
        {enrolled ? "Rige desde el próximo mes." : "El alta empieza este mes."} Dejá el importe vacío para usar la tarifa general.
      </p>
      <SubmitButton>{enrolled ? "Guardar acuerdo" : "Dar de alta"}</SubmitButton>
      {state.message && <p role="alert" className="text-destructive">{state.message}</p>}
      {state.saved && <p role="status">Guardado.</p>}
    </form>
  );
}

export function SubscriptionPaymentForm({ merchantId, month, paymentId, outstandingMinor }: {
  merchantId: string; month: string; paymentId: string; outstandingMinor: number;
}) {
  const [state, action] = useActionState(recordFeePayment.bind(null, merchantId, month, paymentId), initialFormState);
  return (
    <form action={action} className="grid max-w-xs gap-2 text-sm">
      <label className="grid gap-1">
        Importe recibido ($)
        <Input name="amount" inputMode="decimal" required defaultValue={state.values?.amount ?? pesos(outstandingMinor)} />
      </label>
      <label className="grid gap-1">
        Comprobante o referencia
        <Input name="reference" maxLength={200} defaultValue={state.values?.reference} />
      </label>
      <SubmitButton>Registrar pago</SubmitButton>
      {state.message && <p role="alert" className="text-destructive">{state.message}</p>}
      {state.saved && <p role="status">Pago registrado.</p>}
    </form>
  );
}
