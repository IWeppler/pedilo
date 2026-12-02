"use client";

import { formKey, type FormState, initialFormState, minorToPesosInput } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";

import { saveAdSettings } from "./actions";

/** Tarifa y cupo de los banners (ADR 0048). Los ya enviados a revisión conservan su precio. */
export function AdSettingsForm({ settings }: { settings: { bannerDailyMinor: number; maxBannersPerCity: number } }) {
  const [state, formAction] = useActionState<FormState, FormData>(saveAdSettings, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  return (
    <form key={formKey(v)} action={formAction} className="flex flex-wrap items-end gap-4">
      <FormField id="dailyPrice" label="Precio por día ($)" error={err.dailyPrice}>
        <Input
          {...fieldA11y("dailyPrice", err.dailyPrice)}
          inputMode="decimal"
          defaultValue={v?.dailyPrice ?? minorToPesosInput(settings.bannerDailyMinor)}
          className="w-36"
        />
      </FormField>
      <FormField id="maxPerCity" label="Banners a la vez por ciudad" error={err.maxPerCity}>
        <Input
          {...fieldA11y("maxPerCity", err.maxPerCity)}
          type="number"
          min={1}
          max={50}
          defaultValue={v?.maxPerCity ?? String(settings.maxBannersPerCity)}
          className="w-24"
        />
      </FormField>
      <SubmitButton>Guardar</SubmitButton>
      {state.message && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.saved && <p className="w-full text-sm text-muted-foreground">Guardado. Rige para los banners que se envíen desde ahora.</p>}
    </form>
  );
}
