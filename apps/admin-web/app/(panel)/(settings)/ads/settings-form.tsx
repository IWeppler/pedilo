"use client";

import { formKey, type FormState, initialFormState, minorToPesosInput } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";

import { saveAdSettings } from "./actions";

/**
 * Tarifa y cupo de los banners (ADR 0048) y de los destacados (ADR 0073). Los banners ya enviados
 * a revisión y los destacados ya cargados conservan su precio.
 */
export function AdSettingsForm({
  settings,
}: {
  settings: { bannerDailyMinor: number; maxBannersPerCity: number; featuredDailyMinor: number; maxFeaturedPerCity: number };
}) {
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
      <FormField id="featuredDailyPrice" label="Destacado: precio por día ($)" error={err.featuredDailyPrice}>
        <Input
          {...fieldA11y("featuredDailyPrice", err.featuredDailyPrice)}
          inputMode="decimal"
          defaultValue={v?.featuredDailyPrice ?? minorToPesosInput(settings.featuredDailyMinor)}
          className="w-36"
        />
      </FormField>
      <FormField id="maxFeaturedPerCity" label="Destacados a la vez por ciudad" error={err.maxFeaturedPerCity}>
        <Input
          {...fieldA11y("maxFeaturedPerCity", err.maxFeaturedPerCity)}
          type="number"
          min={1}
          max={5}
          defaultValue={v?.maxFeaturedPerCity ?? String(settings.maxFeaturedPerCity)}
          className="w-24"
        />
      </FormField>
      <SubmitButton>Guardar</SubmitButton>
      {state.message && (
        <Alert variant="destructive" className="w-full">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.saved && <p className="w-full text-sm text-muted-foreground">Guardado. Rige para los banners que se envíen y los destacados que se carguen desde ahora.</p>}
    </form>
  );
}
