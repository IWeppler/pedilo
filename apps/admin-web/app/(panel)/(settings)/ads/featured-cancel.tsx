"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { SubmitButton } from "@/components/submit-button";

import { cancelFeatured } from "./actions";

/** Sacar un destacado de la lista. No devuelve el cobro. */
export function FeaturedCancel({ id }: { id: string }) {
  const [state, action] = useActionState(cancelFeatured.bind(null, id), initialFormState);
  return (
    <form action={action} className="flex items-center gap-2">
      <SubmitButton pendingText="Sacando…">Sacar de la lista</SubmitButton>
      {state.message && <span className="text-xs text-destructive">{state.message}</span>}
    </form>
  );
}
