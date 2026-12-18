"use client";

import { formKey, initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";

import { cancelOrder } from "../actions";

const TEXTAREA =
  "w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

/** Cancelar a pedido del comercio (ADR 0038): cuenta como cancelación suya. */
export function CancelOrder({ orderId, merchantId, code }: { orderId: string; merchantId: string; code: string }) {
  const [state, action] = useActionState(cancelOrder.bind(null, orderId, merchantId, code), initialFormState);
  const err = state.fieldErrors?.reason;
  return (
    <form key={formKey(state.values)} action={action} className="grid gap-3">
      {state.message && !err && (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      <FormField id="cancel-reason" label="Motivo" error={err} hint="Lo ve el cliente. Cuenta como cancelación del comercio.">
        <textarea
          {...fieldA11y("cancel-reason", err, true)}
          name="reason"
          defaultValue={state.values?.reason ?? ""}
          rows={2}
          required
          minLength={5}
          maxLength={300}
          className={TEXTAREA}
        />
      </FormField>
      <div>
        <SubmitButton pendingText="Cancelando…">
          Cancelar pedido
        </SubmitButton>
      </div>
    </form>
  );
}
