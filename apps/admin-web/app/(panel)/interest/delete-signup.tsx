"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { deleteSignup } from "./actions";

/** Elimina los datos de una persona que lo pidió. Se confirma en el lugar: no se puede deshacer. */
export function DeleteSignup({ id, name }: { id: string; name: string }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!confirming) {
    return (
      <Button size="sm" variant="outline" aria-label={`Eliminar los datos de ${name}`} onClick={() => setConfirming(true)}>
        Eliminar
      </Button>
    );
  }
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="destructive"
          disabled={pending}
          onClick={() => startTransition(async () => setError((await deleteSignup(id)).error))}
        >
          {pending ? "Eliminando…" : "Eliminar para siempre"}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
          Cancelar
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
