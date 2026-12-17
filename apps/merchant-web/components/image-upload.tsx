"use client";

import { type FormState, initialFormState } from "@pedilo/web-utils";
import { ImagePlus, Trash2 } from "lucide-react";
import { startTransition, useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { PHOTO_TOO_HEAVY, shrinkPhoto } from "@/lib/shrink-photo";
import { cn } from "@/lib/utils";

/**
 * Subir, reemplazar o quitar una foto (ADR 0017). Se achica acá y la API la pasa a WebP, así que
 * se puede elegir directo la foto del celular. `aspect` solo cambia la vista previa.
 */
export function ImageUpload({
  label,
  hint,
  currentUrl,
  upload,
  remove,
  aspect = "square",
}: {
  label: string;
  hint?: string;
  currentUrl: string | null;
  upload: (prev: FormState, formData: FormData) => Promise<FormState>;
  remove: () => Promise<FormState>;
  aspect?: "square" | "wide";
}) {
  const [state, uploadAction, uploading] = useActionState(upload, initialFormState);
  const [removeState, removeAction, removing] = useActionState(remove, initialFormState);
  const [localError, setLocalError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const busy = uploading || preparing;
  const error = localError ?? state.message ?? removeState.message;

  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex flex-wrap items-start gap-4">
        <div
          className={cn(
            "flex items-center justify-center overflow-hidden rounded-lg border bg-muted",
            aspect === "square" ? "size-28" : "h-28 w-72",
          )}
        >
          {currentUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- ya viene optimizada (WebP) desde la API
            <img src={currentUrl} alt="" className="size-full object-cover" />
          ) : (
            <ImagePlus className="size-6 text-muted-foreground" aria-hidden />
          )}
        </div>
        <div className="grid gap-2">
          <label className={cn("inline-flex cursor-pointer", busy && "pointer-events-none opacity-60")}>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                // Para poder elegir la misma foto otra vez si algo falla.
                e.target.value = "";
                setLocalError(null);
                if (!file) return;
                setPreparing(true);
                const light = await shrinkPhoto(file).catch(() => null);
                setPreparing(false);
                if (!light) return setLocalError(PHOTO_TOO_HEAVY);
                const data = new FormData();
                data.set("file", light);
                startTransition(() => uploadAction(data));
              }}
            />
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted">
              <ImagePlus className="size-4" aria-hidden />
              {busy ? "Subiendo…" : currentUrl ? "Cambiar foto" : "Subir foto"}
            </span>
          </label>
          {currentUrl && (
            <form action={removeAction}>
              <Button type="submit" size="sm" variant="ghost" disabled={removing}>
                <Trash2 aria-hidden /> {removing ? "Quitando…" : "Quitar"}
              </Button>
            </form>
          )}
          {hint && <p className="max-w-xs text-xs text-muted-foreground">{hint}</p>}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>
    </div>
  );
}
