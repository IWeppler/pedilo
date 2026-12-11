"use client";

import { initialFormState } from "@pedilo/web-utils";
import { formatARS } from "@pedilo/domain";
import { LoaderCircle } from "lucide-react";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";

import { confirmPayment, reportPaymentDifference } from "./actions";

/**
 * «Ya cobré» / «Llegó la transferencia» (SPEC §8.3). Nunca automático: el comprobante que mande el
 * cliente no prueba el pago, hay que verlo en la cuenta.
 */
export function PaymentConfirm({
  merchantId,
  orderId,
  method,
  totalMinor,
  viaCourier = false,
}: {
  merchantId: string;
  orderId: string;
  method: "CASH" | "TRANSFER";
  totalMinor: number;
  /** Efectivo que cobró el repartidor de Pedilo: se marca cuando te lo entrega. */
  viaCourier?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    confirmPayment.bind(null, merchantId, orderId),
    initialFormState,
  );
  return (
    <form action={formAction} className="grid gap-1">
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending && <LoaderCircle className="animate-spin" aria-hidden />}
        {method === "TRANSFER"
          ? `Confirmar transferencia de ${formatARS(totalMinor)}`
          : viaCourier
            ? `El repartidor rindió ${formatARS(totalMinor)}`
            : `Recibí ${formatARS(totalMinor)}`}
      </Button>
      {state.message && (
        <p className="text-xs text-destructive">{state.message}</p>
      )}
    </form>
  );
}

export function PaymentDifference({ merchantId, orderId }: { merchantId: string; orderId: string }) {
  const [state, action, pending] = useActionState(reportPaymentDifference.bind(null, merchantId, orderId), initialFormState);
  if (state.saved) return <p role="status">Diferencia registrada.</p>;
  return (
    <details>
      <summary className="cursor-pointer">Más opciones de cobro</summary>
      <form action={action} className="mt-2 grid gap-2">
        <label className="grid gap-1">
          Monto recibido en pesos
          <input name="collected" inputMode="decimal" defaultValue={state.values?.collected} required className="rounded border p-2" />
        </label>
        <label className="grid gap-1">
          Motivo
          <textarea name="reason" defaultValue={state.values?.reason} required maxLength={300} className="rounded border p-2" />
        </label>
        <Button type="submit" variant="outline" size="sm" disabled={pending}>Registrar diferencia</Button>
        {state.message && <p role="alert" className="text-destructive">{state.message}</p>}
      </form>
    </details>
  );
}
