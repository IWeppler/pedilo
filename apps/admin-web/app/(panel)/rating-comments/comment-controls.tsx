"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { moderateComment } from "./actions";

export function CommentControls({ id, type, hidden }: { id: string; type: "MERCHANT" | "DELIVERY"; hidden: boolean }) {
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (visible: boolean) => startTransition(async () => {
    const result = await moderateComment(id, type, visible, reason);
    setError(result.error);
    if (!result.error) {
      setEditing(false);
      setReason("");
    }
  });

  if (hidden) {
    return <div className="grid gap-2 sm:flex sm:items-center">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(true)}>{pending ? "Guardando…" : "Restaurar comentario"}</Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>;
  }

  return <div className="grid gap-2">
    {!editing ? (
      <Button size="sm" variant="destructive" className="w-fit" disabled={pending} onClick={() => setEditing(true)}>Ocultar comentario</Button>
    ) : (
      <div className="grid gap-2 rounded-lg border p-3">
        <label htmlFor={`reason-${id}`} className="text-sm font-medium">Motivo (queda registrado para el equipo)</label>
        <textarea id={`reason-${id}`} className="min-h-20 rounded-md border bg-background px-2 py-1.5 text-sm" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} />
        <div className="flex gap-2">
          <Button size="sm" variant="destructive" disabled={pending || reason.trim().length < 10} onClick={() => run(false)}>{pending ? "Guardando…" : "Confirmar ocultamiento"}</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(false)}>Cancelar</Button>
        </div>
      </div>
    )}
    {error && <p className="text-sm text-destructive">{error}</p>}
  </div>;
}
