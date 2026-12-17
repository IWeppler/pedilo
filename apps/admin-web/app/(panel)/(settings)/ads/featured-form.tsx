"use client";

import { formatARS } from "@pedilo/domain";
import { formKey, type FormState, initialFormState } from "@pedilo/web-utils";
import { useActionState, useState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";

import { createFeatured } from "./actions";

/**
 * Destacar un comercio (ADR 0073): comercio, ciudad, desde cuándo y cuántos días. El precio se ve
 * antes de guardar: días × tarifa del día. Se cobra al guardarlo.
 */
export function FeaturedForm({
  merchants,
  cities,
  dailyMinor,
}: {
  merchants: { id: string; name: string }[];
  cities: { id: string; name: string }[];
  dailyMinor: number;
}) {
  const [state, formAction] = useActionState<FormState, FormData>(createFeatured, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  const [days, setDays] = useState(v?.days ?? "7");
  const n = Number(days);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });

  return (
    <form key={formKey(v)} action={formAction} className="grid gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <FormField id="merchantId" label="Comercio" error={err.merchantId}>
          <NativeSelect {...fieldA11y("merchantId", err.merchantId)} defaultValue={v?.merchantId ?? ""} className="w-56">
            <option value="">Elegí un comercio</option>
            {merchants.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="cityId" label="Ciudad" error={err.cityId}>
          <NativeSelect {...fieldA11y("cityId", err.cityId)} defaultValue={v?.cityId ?? (cities.length === 1 ? cities[0]!.id : "")} className="w-44">
            {cities.length !== 1 && <option value="">Elegí la ciudad</option>}
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="startsOn" label="Desde" error={err.startsOn}>
          <Input {...fieldA11y("startsOn", err.startsOn)} type="date" min={today} defaultValue={v?.startsOn ?? today} className="w-40" />
        </FormField>
        <FormField id="days" label="Días" error={err.days}>
          <Input {...fieldA11y("days", err.days)} type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} className="w-20" />
        </FormField>
        <SubmitButton pendingText="Guardando…">Destacar{Number.isInteger(n) && n > 0 ? ` por ${formatARS(n * dailyMinor)}` : ""}</SubmitButton>
      </div>
      {state.message && (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.saved && <p className="text-sm text-muted-foreground">Listo: ya está en la lista de la app, y el cobro quedó en su liquidación.</p>}
    </form>
  );
}
