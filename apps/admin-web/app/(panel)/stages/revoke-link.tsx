"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { revokeLink } from "./share-actions";

export function RevokeLink({ id, label }: { id: string; label: string }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return (
      <Button size="sm" variant="outline" aria-label={`Cerrar el link de ${label}`} onClick={() => setConfirming(true)}>
        Cerrar link
      </Button>
    );
  }
  return (
    <div className="grid gap-2">
      <p>Quien lo tenga no va a poder abrirlo más.</p>
      <div className="flex gap-2">
        <Button size="sm" variant="destructive" disabled={pending} onClick={() => startTransition(async () => setError((await revokeLink(id)).error))}>
          {pending ? "Cerrando…" : "Sí, cerrarlo"}
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
          Cancelar
        </Button>
      </div>
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}
