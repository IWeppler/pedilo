"use client";

import { type FormState, initialFormState } from "@pedilo/web-utils";
import { useActionState, useState } from "react";

import { SubmitButton } from "@/components/submit-button";

const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Un momento del día y sus tipos de comida (ADR 0104). Sin ninguno marcado, ese momento no se muestra. */
export function DaypartForm({
  action,
  daypart,
  foodTypes,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  daypart: { name: string; title: string; fromMinute: number; toMinute: number; foodTypeIds: string[]; custom: boolean };
  foodTypes: Array<{ id: string; name: string }>;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const [editing, setEditing] = useState(false);
  const selected = new Set(daypart.foodTypeIds);
  const names = foodTypes.filter((f) => selected.has(f.id)).map((f) => f.name);

  return (
    <div className="grid content-start gap-2 rounded-lg border p-3">
      <div>
        <p className="text-sm font-medium">
          {daypart.name} <span className="font-normal text-muted-foreground tabular-nums">· {hhmm(daypart.fromMinute)} a {hhmm(daypart.toMinute)}</span>
        </p>
        <p className="text-sm">«{daypart.title}»</p>
      </div>
      {!editing ? (
        <>
          <p className="text-sm text-muted-foreground">{names.length ? names.join(", ") : "No se muestra."}</p>
          {state.message && <p className="text-sm text-destructive">{state.message}</p>}
          <button type="button" onClick={() => setEditing(true)} className="w-fit text-sm font-medium underline underline-offset-2">
            Elegir tipos de comida
          </button>
        </>
      ) : (
        <form
          action={async (formData) => {
            await formAction(formData);
            setEditing(false);
          }}
          className="grid gap-2"
        >
          <div className="grid max-h-48 grid-cols-2 gap-1 overflow-y-auto">
            {foodTypes.map((f) => (
              <label key={f.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="foodTypeIds" value={f.id} defaultChecked={selected.has(f.id)} className="size-4 accent-primary" />
                <span className="truncate">{f.name}</span>
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <SubmitButton>Guardar</SubmitButton>
            <button type="button" onClick={() => setEditing(false)} className="text-sm text-muted-foreground">
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
