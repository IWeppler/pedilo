"use client";

import { PROMO_IMAGE, PROMO_IMAGE_STATUS_LABELS } from "@pedilo/domain";
import { type FormState, initialFormState } from "@pedilo/web-utils";
import { ImagePlus } from "lucide-react";
import { type DragEvent, useActionState, useEffect, useRef, useState, useTransition } from "react";

import { fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Image = { url: string; status: keyof typeof PROMO_IMAGE_STATUS_LABELS; rejectionReason: string | null } | null;

const STATUS_VARIANT = { IN_REVIEW: "secondary", APPROVED: "default", REJECTED: "destructive" } as const;
const ZONE_PCT = `${PROMO_IMAGE.textZone * 100}%`;
const MB = Math.round(PROMO_IMAGE.maxBytes / 1024 / 1024);

/**
 * Imagen propia de una oferta para el inicio de la app (ADR 0103). El comercio la diseña como
 * quiera; la vista previa muestra la tarjeta del tamaño de la app y marca la franja de abajo, que
 * tapa Voyya con el descuento y el nombre del comercio. Cada imagen nueva pasa por revisión.
 */
export function PromotionImageCard({
  image,
  label,
  merchantName,
  upload,
  remove,
}: {
  image: Image;
  /** El descuento como lo escribe la app: «20% off». */
  label: string;
  merchantName: string;
  upload: (prev: FormState, formData: FormData) => Promise<FormState>;
  remove: () => Promise<FormState>;
}) {
  const [state, formAction] = useActionState(upload, initialFormState);
  const [removing, startRemove] = useTransition();
  const [removeError, setRemoveError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [focus, setFocus] = useState({ x: 50, y: 50 });
  const [guide, setGuide] = useState(true);
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview.url) : undefined), [preview]);

  // Al guardar bien, la imagen local ya es la del servidor: se suelta la vista previa.
  const [answered, setAnswered] = useState(state);
  if (state !== answered) {
    setAnswered(state);
    if (state.saved) setPreview(null);
  }

  const pick = (file: File | undefined) => {
    setFileError(null);
    if (!file) return setPreview(null);
    if (file.size > PROMO_IMAGE.maxBytes) {
      setFileError(`La imagen pesa más de ${MB} MB.`);
      return setPreview(null);
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const cropW = Math.min(img.naturalWidth, img.naturalHeight * PROMO_IMAGE.aspect);
      if (cropW < PROMO_IMAGE.minWidth || cropW / PROMO_IMAGE.aspect < PROMO_IMAGE.minHeight) {
        setFileError(`Tiene poca resolución: subí una de al menos ${PROMO_IMAGE.minWidth} × ${PROMO_IMAGE.minHeight} px.`);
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

  const wide = preview ? preview.width / preview.height > PROMO_IMAGE.aspect : false;
  const shownUrl = preview?.url ?? image?.url ?? null;
  const error = fileError ?? state.fieldErrors?.file ?? (state.saved ? null : state.message);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Imagen para el inicio de la app
          {image && !preview && <Badge variant={STATUS_VARIANT[image.status]}>{PROMO_IMAGE_STATUS_LABELS[image.status]}</Badge>}
        </CardTitle>
        <CardDescription className="max-w-[65ch] text-pretty">
          Diseñala como quieras: con tu foto, en Canva o con un diseñador. La franja de abajo la ocupa Voyya con el descuento y el nombre de tu
          comercio, así que no pongas nada importante ahí. Antes de mostrarse, la revisamos.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_auto]">
        <form action={formAction} className="grid gap-4">
          {image?.status === "REJECTED" && !preview && (
            <Alert variant="destructive">
              <AlertDescription>
                <span className="font-medium">No la aprobamos:</span> {image.rejectionReason} Subí otra y la volvemos a revisar.
              </AlertDescription>
            </Alert>
          )}
          {image?.status === "IN_REVIEW" && !preview && (
            <p className="text-sm text-muted-foreground">La estamos revisando. Mientras tanto, la oferta se ve con la foto de tu comercio.</p>
          )}
          {state.saved && <p className="text-sm font-medium">Imagen enviada. Te avisamos cuando la revisemos.</p>}

          <label
            htmlFor="promo-file"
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
              JPG, PNG o WebP de hasta {MB} MB. Se recorta a lo ancho (2 a 1): mínimo {PROMO_IMAGE.minWidth} × {PROMO_IMAGE.minHeight} px, ideal{" "}
              {PROMO_IMAGE.recommendedWidth} × {PROMO_IMAGE.recommendedHeight}.
            </span>
            <input
              ref={fileInput}
              {...fieldA11y("promo-file", error ?? undefined)}
              name="file"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => pick(e.target.files?.[0])}
            />
          </label>
          {error && (
            <p id="promo-file-error" role="alert" className="text-sm text-destructive">
              {error}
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

          <ul className="grid gap-1.5 text-sm text-pretty text-muted-foreground">
            <li>Lo de arriba es tuyo: tu foto, tu logo o el texto que quieras.</li>
            <li>No escribas el descuento en la imagen: lo pone Voyya abajo y siempre coincide con lo que se cobra.</li>
            <li>Usá letras grandes: la tarjeta mide como un tercio de la pantalla de un celular.</li>
          </ul>

          {removeError && <p className="text-sm text-destructive">{removeError}</p>}
          <div className="flex flex-wrap gap-2">
            {preview && !fileError && <SubmitButton pendingText="Enviando…">Enviar a revisión</SubmitButton>}
            {image && !preview && (
              <Button
                type="button"
                variant="outline"
                disabled={removing}
                onClick={() =>
                  startRemove(async () => {
                    setRemoveError(null);
                    const res = await remove();
                    if (!res.saved) setRemoveError(res.message ?? "No se pudo quitar la imagen.");
                  })
                }
              >
                {removing ? "Quitando…" : "Quitar la imagen"}
              </Button>
            )}
          </div>
        </form>

        <aside className="grid justify-items-center gap-3 lg:sticky lg:top-20">
          <OfferPreview imageUrl={shownUrl} focus={preview ? focus : null} label={label} merchantName={merchantName} guide={guide} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={guide} onChange={(e) => setGuide(e.target.checked)} className="size-4 accent-primary" />
            Marcar la franja de Voyya
          </label>
        </aside>
      </CardContent>
    </Card>
  );
}

/**
 * La tarjeta como la ve el cliente, al tamaño de un celular: la imagen 2:1 y, en la franja de abajo,
 * el degradé con el descuento y el comercio (los mismos valores que usa la app). Con la guía, la
 * franja queda marcada para que se vea qué parte de la imagen se tapa.
 */
function OfferPreview({
  imageUrl,
  focus,
  label,
  merchantName,
  guide,
}: {
  imageUrl: string | null;
  focus: { x: number; y: number } | null;
  label: string;
  merchantName: string;
  guide: boolean;
}) {
  return (
    <figure className="grid w-[21rem] gap-2 max-sm:w-full">
      <div className="relative aspect-[2/1] overflow-hidden rounded-2xl bg-muted" aria-hidden>
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:) o la ya subida
          <img src={imageUrl} alt="" className="size-full object-cover" style={focus ? { objectPosition: `${focus.x}% ${focus.y}%` } : undefined} />
        ) : (
          <div className="flex size-full items-start justify-center pt-8 text-xs text-muted-foreground">Tu imagen va acá</div>
        )}
        <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end" style={{ height: `calc(${ZONE_PCT} + 1.5rem)` }}>
          <div className="absolute inset-0 bg-gradient-to-b from-black/0 via-black/55 to-black/80" />
          <div className="relative px-4 pb-3">
            <p className="truncate font-heading text-2xl leading-tight font-extrabold tracking-tight text-white">{label}</p>
            <p className="truncate text-[13px] font-semibold text-white/90">{merchantName}</p>
          </div>
        </div>
        {guide && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 border-t-2 border-dashed border-white/90 bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.14)_0_6px,transparent_6px_12px)]"
            style={{ height: ZONE_PCT }}
          >
            <span className="absolute -top-2.5 right-2 rounded bg-white px-1.5 py-px text-[10px] font-semibold text-black">Franja de Voyya</span>
          </div>
        )}
      </div>
      <figcaption className="text-center text-xs text-muted-foreground">Así se ve en el inicio de la app.</figcaption>
    </figure>
  );
}
