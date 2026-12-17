"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { deleteContact } from "./actions";

/** Elimina los datos de una persona que lo pidió. Se confirma en el lugar: no se puede deshacer. */
export function DeleteContact({ id, name, label = "Eliminar los datos", onDeleted }: { id: string; name: string; label?: string; onDeleted?: () => void }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirming) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-11"
        aria-label={`${label}: ${name}`}
        onClick={() => setConfirming(true)}
      >
        {label}
      </Button>
    );
  }
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="destructive"
          className="max-sm:h-11"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await deleteContact(id);
              setError(result.error);
              if (!result.error) onDeleted?.();
            })
          }
        >
          {pending ? "Eliminando…" : "Eliminar para siempre"}
        </Button>
        <Button size="sm" variant="outline" className="max-sm:h-11" disabled={pending} onClick={() => setConfirming(false)}>
          Cancelar
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
