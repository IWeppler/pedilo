"use client";

import { formKey, type FormState, initialFormState, minorToPesosInput } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";

import { saveServiceFee } from "./actions";

/** ISO → "2027-03-01", el día en Argentina, para el campo de fecha. */
function dayAR(iso: string | null): string {
  if (!iso) return "";
  return new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 10);
}

export function ServiceFeeForm({ settings }: { settings: { amountMinor: number; startsAt: string | null } }) {
  const [state, formAction] = useActionState<FormState, FormData>(saveServiceFee, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  return (
    <form key={formKey(v)} action={formAction} className="flex flex-wrap items-end gap-4">
      <FormField id="amount" label="Monto por pedido ($)" error={err.amount}>
        <Input
          {...fieldA11y("amount", err.amount)}
          inputMode="numeric"
          defaultValue={v?.amount ?? minorToPesosInput(settings.amountMinor)}
          className="w-36"
        />
      </FormField>
      <FormField id="startsOn" label="Se cobra desde" hint="Vacío: todavía no se cobra." error={err.startsOn}>
        <Input {...fieldA11y("startsOn", err.startsOn)} type="date" defaultValue={v?.startsOn ?? dayAR(settings.startsAt)} className="w-44" />
      </FormField>
      <SubmitButton>Guardar</SubmitButton>
      {state.message && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.saved && <p className="w-full text-sm text-muted-foreground">Guardado. Rige para los pedidos nuevos; los ya hechos conservan su tarifa.</p>}
    </form>
  );
}
