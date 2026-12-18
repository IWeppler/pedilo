"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { deleteCampaign, setCampaignPaused } from "./actions";

/** Pausar (sin perder nada) o borrar la campaña. */
export function CampaignControls({ id, paused, ended }: { id: string; paused: boolean; ended: boolean }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ message?: string | undefined }>) =>
    startTransition(async () => {
      const result = await fn();
      setError(result.message ?? null);
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!ended && (
        <Button variant="outline" disabled={pending} onClick={() => run(() => setCampaignPaused(id, !paused))}>
          {paused ? "Reanudar" : "Pausar"}
        </Button>
      )}
      {confirming ? (
        <>
          <span className="text-sm">¿Borrarla con sus números? No se puede deshacer.</span>
          <Button variant="destructive" disabled={pending} onClick={() => run(() => deleteCampaign(id))}>
            Sí, borrar
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            No
          </Button>
        </>
      ) : (
        <Button variant="ghost" onClick={() => setConfirming(true)}>
          Borrar
        </Button>
      )}
      {error && <p className="w-full text-sm text-destructive">{error}</p>}
    </div>
  );
}
