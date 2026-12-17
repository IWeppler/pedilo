"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { Button } from "@/components/ui/button";

import { closeWeek } from "./[id]/billing-actions";

export function CloseWeekButton() {
  const [state, action, pending] = useActionState(closeWeek, initialFormState);
  return (
    <form action={action} className="grid justify-items-start gap-1.5">
      <Button type="submit" variant="outline" size="sm" className="max-sm:h-11" disabled={pending}>
        {pending ? "Cerrando…" : "Cerrar semana ahora"}
      </Button>
      <span role="status" className="text-xs text-muted-foreground empty:hidden">
        {state.message}
      </span>
    </form>
  );
}
