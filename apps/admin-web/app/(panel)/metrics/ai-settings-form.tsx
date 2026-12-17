"use client";

import { formKey, type FormState, initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { fieldA11y, FormField } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";

import { saveAiSettings } from "./ai-actions";

/** Cupo diario de lecturas de carta por comercio (ADR 0075). */
export function AiSettingsForm({ settings }: { settings: { menuReadsPerDay: number } }) {
  const [state, formAction] = useActionState<FormState, FormData>(saveAiSettings, initialFormState);
  const error = state.fieldErrors?.menuReadsPerDay;
  return (
    <form key={formKey(state.values)} action={formAction} className="flex flex-wrap items-end gap-4">
      <FormField id="menuReadsPerDay" label="Lecturas por día" error={error}>
        <Input
          {...fieldA11y("menuReadsPerDay", error)}
          type="number"
          min={0}
          max={200}
          defaultValue={state.values?.menuReadsPerDay ?? String(settings.menuReadsPerDay)}
          className="w-24"
        />
      </FormField>
      <SubmitButton>Guardar</SubmitButton>
      {state.message && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.saved && <p className="w-full text-sm text-muted-foreground">Guardado. Rige desde ahora.</p>}
    </form>
  );
}
