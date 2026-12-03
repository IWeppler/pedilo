"use client";

import { formKey, initialFormState } from "@pedilo/web-utils";
import { useActionState, useTransition } from "react";

import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { clearSurcharge, saveSurcharge } from "./actions";

const HOURS = [1, 2, 3, 4, 6, 8, 12, 24];

/** Prender, cambiar o apagar el recargo del envío de una ciudad. */
export function SurchargeForm({
  cityId,
  cityName,
  current,
}: {
  cityId: string;
  cityName: string;
  current: { percent: number; reason: "RAIN" | "DEMAND" } | null;
}) {
  const [state, formAction] = useActionState(saveSurcharge.bind(null, cityId), initialFormState);
  const [clearing, startClear] = useTransition();
  const v = state.values;
  const err = state.fieldErrors ?? {};
  const id = (name: string) => `${name}-${cityId}`;

  return (
    <form key={formKey(v)} action={formAction} className="grid gap-1.5" aria-label={`Recargo del envío en ${cityName}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor={id("reason")} className="sr-only">
          Motivo
        </label>
        <NativeSelect id={id("reason")} name="reason" defaultValue={v?.reason ?? current?.reason ?? "RAIN"} className="w-32">
          <option value="RAIN">Lluvia</option>
          <option value="DEMAND">Demanda</option>
        </NativeSelect>
        <label htmlFor={id("percent")} className="flex items-center gap-1">
          +
          <Input
            id={id("percent")}
            name="percent"
            type="number"
            min={1}
            max={200}
            required
            defaultValue={v?.percent ?? String(current?.percent ?? 30)}
            aria-invalid={Boolean(err.percent)}
            className="h-8 w-20"
          />
          %
        </label>
        <label htmlFor={id("hours")}>por</label>
        <NativeSelect id={id("hours")} name="hours" defaultValue={v?.hours ?? "2"} className="w-28" aria-invalid={Boolean(err.hours)}>
          {HOURS.map((h) => (
            <option key={h} value={h}>
              {h === 1 ? "1 hora" : `${h} horas`}
            </option>
          ))}
        </NativeSelect>
        <SubmitButton pendingText="Guardando…">{current ? "Cambiar" : "Prender"}</SubmitButton>
        {current && (
          <Button type="button" variant="outline" disabled={clearing} onClick={() => startClear(() => clearSurcharge(cityId))}>
            {clearing ? "Apagando…" : "Apagar ya"}
          </Button>
        )}
      </div>
      {state.message && (
        <p className="text-xs text-destructive">
          {state.message} {err.percent ?? ""} {err.hours ?? ""}
        </p>
      )}
    </form>
  );
}
