"use client";

import { STAGE_DECISION_LABELS, type StageDecisionKind } from "@pedilo/domain";
import { formKey, type FormState, initialFormState } from "@pedilo/web-utils";
import { useActionState, useState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SidePanel } from "@/components/side-panel";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { decideStage } from "./actions";

interface Props {
  index: number;
  name: string;
  /** La etapa que sigue; null si es la última. */
  nextName: string | null;
  endsOn: string | null;
  today: string;
  urgent: boolean;
}

export function DecisionForm(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={props.urgent ? "default" : "outline"} className="w-fit max-sm:h-11" onClick={() => setOpen(true)}>
        {props.urgent ? "Decidir" : "Decidir ahora"}
      </Button>
      <SidePanel open={open} onOpenChange={setOpen} title={`¿Qué hacemos con ${props.name}?`} subtitle="Queda anotado con la fecha y el motivo.">
        <Fields {...props} />
      </SidePanel>
    </>
  );
}

function Fields({ index, nextName, endsOn, today }: Props) {
  const [state, action] = useActionState<FormState, FormData>(decideStage.bind(null, index), initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  const [decision, setDecision] = useState<StageDecisionKind | null>(null);
  const meaning: Record<StageDecisionKind, string> = {
    ADVANCE: nextName ? `Termina y empieza ${nextName}.` : "Se da por cumplida y termina hoy.",
    EXTEND: "Sigue hasta una fecha nueva. Las etapas que se pisen se corren.",
    STOP: "Termina hoy y no se empieza la siguiente.",
  };
  const dateLabel = decision === "EXTEND" ? "Hasta cuándo sigue" : decision === "ADVANCE" && nextName ? `Cuándo empieza ${nextName}` : null;
  return (
    <form key={formKey(v)} action={action} className="grid gap-5">
      <fieldset className="grid gap-2">
        <legend className="mb-2 font-medium">Decisión</legend>
        {(Object.keys(STAGE_DECISION_LABELS) as StageDecisionKind[]).map((kind) => (
          <label
            key={kind}
            className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors hover:bg-muted/60 has-checked:border-foreground has-checked:ring-1 has-checked:ring-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          >
            <input type="radio" name="decision" value={kind} required checked={decision === kind} onChange={() => setDecision(kind)} className="mt-0.5 size-4 accent-foreground" />
            <span className="grid gap-0.5">
              <span className="font-medium">{STAGE_DECISION_LABELS[kind]}</span>
              <span className="text-muted-foreground">{meaning[kind]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {dateLabel && (
        <FormField id="date" label={dateLabel} error={err.date}>
          <Input
            key={decision}
            {...fieldA11y("date", err.date)}
            type="date"
            required
            min={decision === "EXTEND" ? (endsOn && endsOn > today ? endsOn : today) : undefined}
            defaultValue={v?.date ?? (decision === "ADVANCE" ? today : "")}
            className="w-44"
          />
        </FormField>
      )}
      <FormField id="reason" label="Por qué" hint="También lo ve quien tenga un link de inversor." error={err.reason}>
        <textarea
          {...fieldA11y("reason", err.reason, true)}
          rows={4}
          required
          minLength={3}
          maxLength={600}
          defaultValue={v?.reason ?? ""}
          className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
        />
      </FormField>
      {state.message && (
        <p className="text-destructive" role="alert">
          {state.message}
        </p>
      )}
      <SubmitButton>Guardar decisión</SubmitButton>
    </form>
  );
}
