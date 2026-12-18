"use client";

import type { Banner } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { type FormState, initialFormState } from "@pedilo/web-utils";
import { Check, ImagePlus } from "lucide-react";
import Link from "next/link";
import { type DragEvent, useActionState, useEffect, useRef, useState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isoToLocalInput } from "@/lib/datetime";
import { cn } from "@/lib/utils";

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

const STEPS = ["Imagen", "Dónde y cuándo", "Revisar"] as const;
/** En qué paso está cada campo, para volver a él si el servidor lo marca. */
const STEP_OF: Record<string, number> = { file: 0, cityId: 1, startsAt: 1, endsAt: 1 };

const shortDate = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const when = (local: string) => {
  const d = new Date(local);
  return Number.isFinite(d.getTime()) ? shortDate.format(d) : "";
};

/**
 * Banner de la home de la app (ADR 0048), por pasos: la imagen y su encuadre, dónde y
 * cuándo sale, y revisar. Al costado, un celular muestra cómo lo ve el cliente mientras se arma.
 * El texto va en la imagen: el texto alternativo se completa con el nombre del comercio.
 * Todos los pasos quedan montados (ocultos) para que el formulario mande todo junto, foto incluida.
 */
export function BannerEditor({
  action,
  banner,
  cities,
  specs,
  merchantName,
  cancelHref,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  banner?: Banner;
  cities: Array<{ id: string; name: string }>;
  specs: BannerSpecs;
  merchantName: string;
  cancelHref: string;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const err = state.fieldErrors ?? {};
  const [step, setStep] = useState(0);
  const [stepError, setStepError] = useState<string | null>(null);

  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focus, setFocus] = useState({ x: 50, y: 50 });
  const [cityId, setCityId] = useState(banner?.cityId ?? cities[0]?.id ?? "");
  const [dates, setDates] = useState(() => {
    const now = Date.now();
    return {
      startsAt: isoToLocalInput(banner?.startsAt ?? new Date(now).toISOString()),
      endsAt: isoToLocalInput(banner?.endsAt ?? new Date(now + 7 * DAY_MS).toISOString()),
    };
  });
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview.url) : undefined), [preview]);

  // Después de cada respuesta React vacía los campos no controlados, la foto también: se vuelve a
  // poner la que se eligió, para que la vista previa y lo que se manda sigan siendo lo mismo.
  const chosen = useRef<File | null>(null);
  useEffect(() => {
    const input = fileInput.current;
    if (!input || !chosen.current || input.files?.length) return;
    const transfer = new DataTransfer();
    transfer.items.add(chosen.current);
    input.files = transfer.files;
  }, [state]);

  // Si el servidor marca un campo, se vuelve al paso donde está (una vez por respuesta).
  const [answered, setAnswered] = useState(state);
  if (state !== answered) {
    setAnswered(state);
    const steps = Object.keys(state.fieldErrors ?? {}).map((k) => STEP_OF[k] ?? 2);
    if (steps.length > 0) setStep(Math.min(...steps));
  }

  const pick = (file: File | undefined) => {
    setFileError(null);
    setStepError(null);
    chosen.current = file ?? null;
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
      setFocus({ x: 50, y: 50 });
      setPreview({ url, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.src = url;
  };

  const drop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    const files = e.dataTransfer.files;
    if (!files[0] || !fileInput.current) return;
    fileInput.current.files = files;
    pick(files[0]);
  };

  const start = new Date(dates.startsAt).getTime();
  const end = new Date(dates.endsAt).getTime();
  const days = Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.ceil((end - start) / DAY_MS) : null;
  const tooLong = days !== null && days > specs.maxDays;
  // Qué eje se puede mover: si la foto es más ancha que 2:1, el horizontal; si no, el vertical.
  const wide = preview ? preview.width / preview.height > 2 : false;
  const shownUrl = preview?.url ?? banner?.imageUrl ?? null;
  const cityName = cities.find((c) => c.id === cityId)?.name ?? "";

  /** Lo que falta para pasar del paso; null si está todo. */
  const missing = (at: number): string | null => {
    if (at === 0) return !shownUrl ? "Subí la imagen del banner." : fileError;
    if (at === 1) {
      if (!cityId) return "Elegí la ciudad.";
      if (days === null) return "La fecha de fin tiene que ser después de la de inicio.";
      if (tooLong) return `Puede durar hasta ${specs.maxDays} días.`;
    }
    return null;
  };
  const go = (to: number) => {
    // Para adelante, solo si lo de antes está completo.
    for (let at = step; at < to; at++) {
      const problem = missing(at);
      if (problem) {
        setStep(at);
        setStepError(problem);
        return;
      }
    }
    setStepError(null);
    setStep(to);
  };

  return (
    <form action={formAction} className="grid max-w-5xl items-start gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="grid min-w-0 gap-6">
        {(state.message || banner?.rejectionReason) && (
          <Alert variant="destructive">
            <AlertDescription>{state.message ?? `Rechazado: ${banner!.rejectionReason}`}</AlertDescription>
          </Alert>
        )}

        <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Pasos">
          {STEPS.map((label, i) => {
            const done = i < step;
            return (
              <li key={label}>
                <button
                  type="button"
                  onClick={() => go(i)}
                  aria-current={i === step ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-md py-1 transition-colors duration-150 ease-out focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                    i === step ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border text-xs tabular-nums transition-colors duration-150 ease-out",
                      i === step && "border-foreground bg-foreground text-background",
                      done && "border-primary bg-primary text-primary-foreground",
                    )}
                  >
                    {done ? <Check className="size-3.5" /> : i + 1}
                  </span>
                  {label}
                </button>
              </li>
            );
          })}
        </ol>

        {/* 1. Imagen */}
        <section hidden={step !== 0} aria-label={STEPS[0]} className="grid gap-4">
          <label
            htmlFor="file"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center transition-colors duration-150 ease-out hover:bg-muted/50 has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
              dragging && "border-primary bg-primary/5",
            )}
          >
            <ImagePlus className="size-6 text-muted-foreground" aria-hidden />
            <span className="font-medium">{shownUrl ? "Cambiar la imagen" : "Elegí una imagen o arrastrala acá"}</span>
            <span className="max-w-[46ch] text-xs text-pretty text-muted-foreground">
              JPG, PNG o WebP de hasta {Math.round(specs.maxBytes / 1024 / 1024)} MB. Se recorta a lo ancho (2 a 1): mínimo {specs.minWidth} × {specs.minHeight}{" "}
              px, ideal {specs.recommendedWidth} × {specs.recommendedHeight}.
            </span>
            <input
              ref={fileInput}
              {...fieldA11y("file", fileError ?? err.file)}
              name="file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => pick(e.target.files?.[0])}
            />
          </label>
          {(fileError ?? err.file) && (
            <p id="file-error" role="alert" className="text-sm text-destructive">
              {fileError ?? err.file}
            </p>
          )}

          {preview && (
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">{wide ? "Encuadre: mover a los costados" : "Encuadre: mover para arriba o abajo"}</span>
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

          <p className="text-sm text-pretty text-muted-foreground">
            El texto va en la imagen: escribí la promo en tu foto antes de subirla, con letras grandes que se lean en un celular.
          </p>
        </section>

        {/* 2. Dónde y cuándo */}
        <section hidden={step !== 1} aria-label={STEPS[1]} className="grid gap-4">
          <FormField id="cityId" label="Ciudad" error={err.cityId}>
            <NativeSelect {...fieldA11y("cityId", err.cityId)} name="cityId" value={cityId} onChange={(e) => setCityId(e.target.value)} className="sm:max-w-xs">
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>

          {/* Las dos fechas a la misma altura: las ayudas van en una línea aparte, abajo. */}
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <FormField id="startsAt" label="Desde" error={err.startsAt}>
              <Input
                {...fieldA11y("startsAt", err.startsAt)}
                name="startsAt"
                type="datetime-local"
                value={dates.startsAt}
                onChange={(e) => setDates((d) => ({ ...d, startsAt: e.target.value }))}
              />
            </FormField>
            <FormField id="endsAt" label="Hasta" error={err.endsAt}>
              <Input
                {...fieldA11y("endsAt", err.endsAt)}
                name="endsAt"
                type="datetime-local"
                value={dates.endsAt}
                onChange={(e) => setDates((d) => ({ ...d, endsAt: e.target.value }))}
              />
            </FormField>
          </div>
          <p className={cn("text-sm", tooLong ? "text-destructive" : "text-muted-foreground")}>
            {days === null
              ? "La fecha de fin tiene que ser después de la de inicio."
              : `${days} ${days === 1 ? "día" : "días"}${tooLong ? `: puede durar hasta ${specs.maxDays}.` : ` de ${specs.maxDays} posibles.`}`}
          </p>
        </section>

        {/* 3. Revisar */}
        <section hidden={step !== 2} aria-label={STEPS[2]} className="grid gap-5">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground">Dónde</dt>
              <dd>{cityName}</dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-muted-foreground">Cuándo</dt>
              <dd>
                {when(dates.startsAt)} a {when(dates.endsAt)}
              </dd>
            </div>
            {days !== null && (
              <div className="grid gap-0.5">
                <dt className="text-muted-foreground">Cuesta</dt>
                <dd>
                  <span className="text-base font-semibold tabular-nums">{formatARS(days * specs.dailyPriceMinor)}</span>{" "}
                  <span className="text-muted-foreground tabular-nums">
                    ({days} × {formatARS(specs.dailyPriceMinor)})
                  </span>
                </dd>
              </div>
            )}
          </dl>
          <p className="text-sm text-muted-foreground">Se cobra en tu liquidación semanal cuando lo aprobamos.</p>

          <div className="grid gap-2 rounded-lg border p-4 text-sm">
            <p className="font-medium">Antes de enviarlo, revisá que:</p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>la foto sea de tu comercio o tus productos, nítida y sin marcas de agua de otros;</li>
              <li>el texto se lea bien en un celular;</li>
              <li>los precios y descuentos sean reales y digan hasta cuándo valen;</li>
              <li>no tenga teléfonos, WhatsApp ni links: los pedidos van por Voyya;</li>
              <li>si promociona alcohol, tenga la leyenda «Beber con moderación. Prohibida su venta a menores de 18 años».</li>
            </ul>
          </div>
        </section>

        <input type="hidden" name="title" value={banner?.title ?? `Publicidad de ${merchantName}`.slice(0, 80)} />

        {stepError && (
          <p role="alert" className="text-sm text-destructive">
            {stepError}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {step > 0 && (
            <Button type="button" variant="outline" onClick={() => go(step - 1)}>
              Atrás
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={() => go(step + 1)}>
              Siguiente
            </Button>
          ) : (
            <SubmitButton>Guardar borrador</SubmitButton>
          )}
          <Link href={cancelHref} className={cn(buttonVariants({ variant: "ghost" }), "ml-auto")}>
            Cancelar
          </Link>
        </div>
      </div>

      <aside className="grid justify-items-center gap-3 max-lg:-order-1 lg:sticky lg:top-20" aria-label="Vista previa">
        <p className="text-sm font-medium">Así lo ve el cliente</p>
        <PhonePreview imageUrl={shownUrl} focus={preview ? focus : null} />
        <p className="max-w-[30ch] text-center text-xs text-pretty text-muted-foreground">
          En el inicio de la app{cityName ? `, en ${cityName}` : ""}
          {days !== null ? `, del ${when(dates.startsAt)} al ${when(dates.endsAt)}` : ""}.
        </p>
      </aside>
    </form>
  );
}

/** El inicio de la app en un celular, con el banner en su lugar. Lo demás es solo la silueta. */
function PhonePreview({ imageUrl, focus }: { imageUrl: string | null; focus: { x: number; y: number } | null }) {
  const bar = "rounded-full bg-muted";
  return (
    <div className="w-60 rounded-[2rem] border-[6px] border-foreground/85 bg-background p-3 shadow-lg max-lg:w-56" aria-hidden>
      <div className="mx-auto mb-3 h-1.5 w-14 rounded-full bg-foreground/15" />
      <div className="grid gap-3">
        <div className="flex items-center gap-2">
          <div className="size-7 rounded-full bg-muted" />
          <div className="grid flex-1 gap-1">
            <div className={cn(bar, "h-1.5 w-12")} />
            <div className={cn(bar, "h-2 w-24")} />
          </div>
        </div>
        <div className="h-7 rounded-full bg-muted" />

        <div className="relative aspect-[2/1] overflow-hidden rounded-xl bg-muted">
          {imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:)
            <img
              src={imageUrl}
              alt=""
              className="size-full object-cover"
              style={focus ? { objectPosition: `${focus.x}% ${focus.y}%` } : undefined}
            />
          ) : (
            <div className="flex size-full items-center justify-center border border-dashed border-foreground/20 text-[11px] text-muted-foreground rounded-xl">
              Tu imagen va acá
            </div>
          )}
          <span className="absolute top-1.5 left-1.5 rounded bg-black/60 px-1 py-px text-[9px] font-medium text-white">Publicidad</span>
        </div>

        <div className={cn(bar, "h-2 w-20")} />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-2">
            <div className="size-9 shrink-0 rounded-lg bg-muted" />
            <div className="grid flex-1 gap-1">
              <div className={cn(bar, "h-2", i === 1 ? "w-20" : "w-28")} />
              <div className={cn(bar, "h-1.5 w-16")} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
