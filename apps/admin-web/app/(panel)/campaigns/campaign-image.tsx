"use client";

import { type FormState, initialFormState } from "@pedilo/web-utils";
import { useActionState, useState, useTransition } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";

/** Imagen 2:1 de la campaña: va arriba del título en el inicio. */
export function CampaignImage({
  imageUrl,
  upload,
  remove,
}: {
  imageUrl: string | null;
  upload: (prev: FormState, formData: FormData) => Promise<FormState>;
  remove: () => Promise<FormState>;
}) {
  const [state, formAction] = useActionState(upload, initialFormState);
  const [preview, setPreview] = useState<string | null>(null);
  const [focusY, setFocusY] = useState(50);
  const [removing, startRemove] = useTransition();
  const shown = preview ?? imageUrl;

  return (
    <form action={formAction} className="grid gap-3">
      <div className="relative aspect-[2/1] w-full max-w-md overflow-hidden rounded-xl border bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element -- imagen local o de la API */}
        {shown ? <img src={shown} alt="Imagen de la campaña" className="size-full object-cover" style={{ objectPosition: `50% ${focusY}%` }} /> : (
          <span className="grid size-full place-items-center px-6 text-center text-sm text-muted-foreground">Sin imagen: la campaña arranca con el título.</span>
        )}
      </div>
      <input
        type="file"
        name="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          setPreview(file ? URL.createObjectURL(file) : null);
        }}
        className="text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm"
      />
      {preview && (
        <label className="grid max-w-md gap-1 text-sm">
          Encuadre vertical
          <input type="range" name="focusY" min={0} max={100} value={focusY} onChange={(e) => setFocusY(Number(e.target.value))} className="accent-primary" />
        </label>
      )}
      <p className="text-xs text-muted-foreground">JPG, PNG o WebP hasta 2 MB, de al menos 1080 × 540 px. Se recorta a 2:1.</p>
      {state.message && <p className="text-sm text-destructive">{state.message}</p>}
      <div className="flex gap-2">
        {preview && <SubmitButton pendingText="Subiendo…">Subir imagen</SubmitButton>}
        {imageUrl && !preview && (
          <Button type="button" variant="outline" disabled={removing} onClick={() => startRemove(async () => void (await remove()))}>
            Quitar la imagen
          </Button>
        )}
      </div>
    </form>
  );
}
