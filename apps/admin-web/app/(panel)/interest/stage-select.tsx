"use client";

import { INTEREST_STAGE_LABELS, INTEREST_STAGES, type InterestStage } from "@pedilo/domain";
import { useOptimistic, useState, useTransition } from "react";

import { NativeSelect } from "@/components/native-select";

import { setStage } from "./actions";

/** Cambia la etapa al elegirla. Si falla, vuelve a la anterior y lo dice. */
export function StageSelect({ id, name, stage }: { id: string; name: string; stage: InterestStage }) {
  const [, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(stage);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-1">
      <NativeSelect
        aria-label={`Etapa de ${name}`}
        className="w-40"
        value={shown}
        onChange={(event) => {
          const next = event.target.value as InterestStage;
          startTransition(async () => {
            setShown(next);
            setError((await setStage(id, next)).error);
          });
        }}
      >
        {INTEREST_STAGES.map((s) => (
          <option key={s} value={s}>
            {INTEREST_STAGE_LABELS[s]}
          </option>
        ))}
      </NativeSelect>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
