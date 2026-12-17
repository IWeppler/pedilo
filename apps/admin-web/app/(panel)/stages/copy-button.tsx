"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

export function CopyButton({ text }: { text: string }) {
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const current = result?.text === text ? result : null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => setResult({ text, ok: true }),
            () => setResult({ text, ok: false }),
          )
        }
      >
        Copiar link
      </Button>
      <span className="text-sm text-muted-foreground" role="status">
        {current && (current.ok ? "Copiado." : "No se pudo copiar. Seleccionalo y copialo a mano.")}
      </span>
    </>
  );
}
