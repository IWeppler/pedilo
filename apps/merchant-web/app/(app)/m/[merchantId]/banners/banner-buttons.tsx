"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { pauseBanner, submitBanner } from "./actions";

/** Enviar a revisión, pausar o reanudar, desde la lista (ADR 0048). */
export function BannerButtons({ merchantId, bannerId, phase }: { merchantId: string; bannerId: string; phase: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ message?: string | undefined }>) =>
    startTransition(async () => {
      const result = await fn();
      setError(result.message ?? null);
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(phase === "DRAFT" || phase === "REJECTED") && (
        <Button size="sm" disabled={pending} onClick={() => run(() => submitBanner(merchantId, bannerId))}>
          Enviar a revisión
        </Button>
      )}
      {(phase === "LIVE" || phase === "SCHEDULED") && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => pauseBanner(merchantId, bannerId, true))}>
          Pausar
        </Button>
      )}
      {phase === "PAUSED" && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => pauseBanner(merchantId, bannerId, false))}>
          Reanudar
        </Button>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
