"use client";

import type { Banner } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { formKey, type FormState, initialFormState } from "@pedilo/web-utils";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isoToLocalInput } from "@/lib/datetime";

export interface BannerSpecs {
  minWidth: number;
  minHeight: number;
  recommendedWidth: number;
  recommendedHeight: number;
  maxBytes: number;
  maxDays: number;
  dailyPriceMinor: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Banner de la home de la app (ADR 0048). El comercio sube cualquier foto y elige el encuadre:
 * la vista previa muestra exactamente el recorte 2:1 que se va a guardar.
 */
export function BannerEditor({
  action,
  banner,
  cities,
  specs,
  cancelHref,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  banner?: Banner;
  cities: Array<{ id: string; name: string }>;
  specs: BannerSpecs;
  cancelHref: string;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  const value = (key: string, fallback: string) => v?.[key] ?? fallback;

  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [focus, setFocus] = useState({ x: 50, y: 50 });
  const [dates, setDates] = useState(() => {
    const now = Date.now();
    return {
      startsAt: value("startsAt", isoToLocalInput(banner?.startsAt ?? new Date(now).toISOString())),
      endsAt: value("endsAt", isoToLocalInput(banner?.endsAt ?? new Date(now + 7 * DAY_MS).toISOString())),
    };
  });
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview.url) : undefined), [preview]);

  const pick = (file: File | undefined) => {
    setFileError(null);
    if (!file) return setPreview(null);
    if (file.size > specs.maxBytes) {
      setFileError(`La imagen pesa más de ${Math.round(specs.maxBytes / 1024 / 1024)} MB.`);
      return setPreview(null);
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const cropW = Math.min(img.naturalWidth, img.naturalHeight * 2);
      if (cropW < specs.minWidth || cropW / 2 < specs.minHeight) {
        setFileError(`Tiene poca resolución: subí una de al menos ${specs.minWidth} × ${specs.minHeight} px.`);
      }
      setPreview({ url, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = url;
  };

  const start = new Date(dates.startsAt).getTime();
  const end = new Date(dates.endsAt).getTime();
  const days = Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.ceil((end - start) / DAY_MS) : null;
  // Qué eje se puede mover: si la foto es más ancha que 2:1, el horizontal; si no, el vertical.
  const wide = preview ? preview.width / preview.height > 2 : false;
  const shownUrl = preview?.url ?? banner?.imageUrl ?? null;

  return (
    <form key={formKey(v)} action={formAction} className="grid max-w-2xl gap-5">
      {(state.message || banner?.rejectionReason) && (
        <Alert variant="destructive">
          <AlertDescription>{state.message ?? `Rechazado: ${banner!.rejectionReason}`}</AlertDescription>
        </Alert>
      )}

      <FormField
        id="file"
        label="Imagen"
        error={fileError ?? err.file}
        hint={`JPG, PNG o WebP de hasta ${Math.round(specs.maxBytes / 1024 / 1024)} MB. Se recorta a 2:1: mínimo ${specs.minWidth} × ${specs.minHeight} px, ideal ${specs.recommendedWidth} × ${specs.recommendedHeight} o más.`}
      >
        <Input {...fieldA11y("file", fileError ?? err.file)} name="file" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => pick(e.target.files?.[0])} />
      </FormField>

      {shownUrl && (
        <div className="grid gap-2">
          <p className="text-sm font-medium">Así se ve en la app</p>
          <div className="relative aspect-[2/1] w-full max-w-md overflow-hidden rounded-xl border bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:) */}
            <img
              src={shownUrl}
              alt=""
              className="size-full object-cover"
              style={preview ? { objectPosition: `${focus.x}% ${focus.y}%` } : undefined}
            />
            <span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">Publicidad</span>
          </div>
          {preview && (
            <label className="grid max-w-md gap-1 text-sm">
              {wide ? "Mover a los costados" : "Mover para arriba o abajo"}
              <input
                type="range"
                min={0}
                max={100}
                value={wide ? focus.x : focus.y}
                onChange={(e) => setFocus((f) => (wide ? { ...f, x: Number(e.target.value) } : { ...f, y: Number(e.target.value) }))}
                className="accent-primary"
              />
            </label>
          )}
          <input type="hidden" name="focusX" value={focus.x} />
          <input type="hidden" name="focusY" value={focus.y} />
        </div>
      )}

      <FormField id="title" label="¿Qué dice o muestra?" error={err.title} hint="Lo leen los lectores de pantalla. Por ejemplo: «20% en pizzas todo diciembre».">
        <Input {...fieldA11y("title", err.title)} defaultValue={value("title", banner?.title ?? "")} required minLength={3} maxLength={80} />
      </FormField>

      <FormField id="cityId" label="Ciudad" error={err.cityId}>
        <NativeSelect {...fieldA11y("cityId", err.cityId)} defaultValue={value("cityId", banner?.cityId ?? cities[0]?.id ?? "")}>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>

      <div className="flex flex-wrap gap-4">
        <FormField id="startsAt" label="Desde" error={err.startsAt}>
          <Input
            {...fieldA11y("startsAt", err.startsAt)}
            type="datetime-local"
            value={dates.startsAt}
            onChange={(e) => setDates((d) => ({ ...d, startsAt: e.target.value }))}
          />
        </FormField>
        <FormField id="endsAt" label="Hasta" error={err.endsAt} hint={`Hasta ${specs.maxDays} días.`}>
          <Input {...fieldA11y("endsAt", err.endsAt)} type="datetime-local" value={dates.endsAt} onChange={(e) => setDates((d) => ({ ...d, endsAt: e.target.value }))} />
        </FormField>
      </div>
      {days !== null && (
        <p className="text-sm">
          {days} {days === 1 ? "día" : "días"} × {formatARS(specs.dailyPriceMinor)} = <strong>{formatARS(days * specs.dailyPriceMinor)}</strong>. Se cobra
          en tu liquidación semanal cuando lo aprobamos.
        </p>
      )}

      <div className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Antes de enviarlo, revisá que:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>la foto sea de tu comercio o tus productos, nítida y sin marcas de agua de otros;</li>
          <li>el texto se lea bien en un celular;</li>
          <li>los precios y descuentos sean reales y digan hasta cuándo valen;</li>
          <li>no tenga teléfonos, WhatsApp ni links: los pedidos van por Pedilo;</li>
          <li>si promociona alcohol, tenga la leyenda «Beber con moderación. Prohibida su venta a menores de 18 años».</li>
        </ul>
      </div>

      <div className="flex gap-2">
        <SubmitButton>Guardar borrador</SubmitButton>
        <Link href={cancelHref} className={buttonVariants({ variant: "ghost" })}>
          Cancelar
        </Link>
      </div>
    </form>
  );
}
