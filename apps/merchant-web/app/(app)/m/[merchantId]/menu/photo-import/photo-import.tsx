"use client";

import type { MenuPhotoStatus } from "@pedilo/api-client";
import {
  applyCatalogItem,
  catalogPhotos,
  countEdited,
  editPhotoRow,
  photoImportRows,
  type PhotoRow,
  toPhotoRows,
} from "@pedilo/web-utils";
import { Camera, Loader2, ScanText, X } from "lucide-react";
import Link from "next/link";
import posthog from "posthog-js";
import { useEffect, useRef, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fitForUpload, MenuImageError, prepareMenuImages } from "@/lib/menu-images";
import { cn } from "@/lib/utils";

import { importCatalog, type ImportResult, readMenuPhotos, setCatalogPhotos } from "../actions";

const PHOTO_BATCH = 5;
const FAILED = "Se cortó la conexión. Probá de nuevo.";

interface Page {
  file: File;
  url: string;
}
/** Vista previa (`dryRun`) de la API para unas filas: `signature` dice para cuáles. */
interface Plan {
  signature: string;
  summary: ImportResult["summary"];
  byKey: Map<number, ImportResult["rows"][number]>;
}
type Busy = "preparing" | "reading" | "importing" | null;

const signatureOf = (rows: PhotoRow[]) => JSON.stringify(photoImportRows(rows));

/**
 * Cargar el menú desde fotos de la carta (ADR 0075): elegir fotos o un PDF → la IA arma las filas →
 * el comercio las revisa con la misma vista previa que la planilla → confirma. Nada se publica antes.
 */
export function PhotoImport({ merchantId, status }: { merchantId: string; status: MenuPhotoStatus }) {
  const [pages, setPages] = useState<Page[]>([]);
  const [readsLeft, setReadsLeft] = useState(status.readsLeft);
  const [rows, setRows] = useState<PhotoRow[] | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [photos, setPhotos] = useState<{ done: number; total: number } | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Solo vale la última vista previa: las anteriores pueden llegar tarde.
  const seq = useRef(0);
  const readAt = useRef(0);
  const urls = useRef<string[]>([]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      urls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  const onFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setError(null);
    setBusy("preparing");
    try {
      const ready = await prepareMenuImages(files, status.maxImages - pages.length);
      const next = ready.map((file) => ({ file, url: URL.createObjectURL(file) }));
      urls.current.push(...next.map((p) => p.url));
      setPages([...pages, ...next]);
    } catch (err) {
      setError(err instanceof MenuImageError ? err.message : "No pudimos preparar las fotos. Probá de nuevo.");
    }
    setBusy(null);
  };

  const preview = async (current: PhotoRow[]) => {
    const id = ++seq.current;
    const { rows: body, keys } = photoImportRows(current);
    if (body.length === 0) return setPlan(null);
    const res = await importCatalog(merchantId, body, true).catch(() => ({ error: FAILED }));
    if (id !== seq.current) return;
    if ("error" in res) return setError(res.error);
    setError(null);
    setPlan({
      signature: signatureOf(current),
      summary: res.result.summary,
      byKey: new Map(res.result.rows.map((r) => [keys[r.index]!, r])),
    });
  };

  const change = (next: PhotoRow[], wait = 0) => {
    setRows(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void preview(next), wait);
  };
  const changeRow = (key: number, update: (row: PhotoRow) => PhotoRow, wait = 0) =>
    change(rows!.map((r) => (r.key === key ? update(r) : r)), wait);

  const read = async (detail: boolean) => {
    setError(null);
    setBusy("reading");
    const send = async () => {
      const body = new FormData();
      (await fitForUpload(pages.map((p) => p.file))).forEach((file) => body.append("file", file));
      return readMenuPhotos(merchantId, body, detail);
    };
    const res = await send().catch((err: unknown) => ({ error: err instanceof MenuImageError ? err.message : FAILED }));
    setBusy(null);
    if ("error" in res) return setError(res.error);
    setReadsLeft(res.readsLeft);
    posthog.capture("menu_photo_read", {
      page_count: pages.length,
      row_count: res.rows.length,
      review_count: res.rows.filter((r) => r.review).length,
      detail,
    });
    if (res.rows.length === 0) {
      setRows(null);
      return setError("No encontramos productos en las fotos. Probá con una más nítida, de frente y sin reflejos.");
    }
    readAt.current = Date.now();
    setPlan(null);
    change(toPhotoRows(res.rows));
  };

  const commit = async () => {
    if (!rows) return;
    setError(null);
    setBusy("importing");
    const { rows: body, keys } = photoImportRows(rows);
    const res = await importCatalog(merchantId, body, false).catch(() => ({ error: FAILED }));
    setBusy(null);
    if ("error" in res) return setError(res.error);
    const { summary } = res.result;
    setDone(res.result);
    posthog.capture("menu_photo_imported", {
      created_count: summary.create,
      updated_count: summary.update,
      skipped_error_count: summary.error,
      read_count: rows.length,
      edited_count: countEdited(rows),
      excluded_count: rows.length - body.length,
      review_seconds: Math.round((Date.now() - readAt.current) / 1000),
    });
    const pendingPhotos = catalogPhotos(rows, keys, res.result.rows);
    for (let i = 0; i < pendingPhotos.length; i += PHOTO_BATCH) {
      setPhotos({ done: i, total: pendingPhotos.length });
      // Una foto que falla no importa: el producto ya está y se le puede subir después.
      await setCatalogPhotos(merchantId, pendingPhotos.slice(i, i + PHOTO_BATCH)).catch(() => undefined);
    }
    setPhotos(null);
  };

  if (done) {
    const s = done.summary;
    return (
      <Card>
        <CardHeader>
          <CardTitle>Listo</CardTitle>
          <CardDescription>
            {s.create} {s.create === 1 ? "producto nuevo" : "productos nuevos"} y {s.update} {s.update === 1 ? "actualizado" : "actualizados"}.
            Si alguno tiene tamaños o gustos, abrilo y agregáselos.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {photos && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Poniendo las fotos del catálogo: {photos.done} de {photos.total}. No cierres esta
              página.
            </p>
          )}
          <div>
            <Link href={`/m/${merchantId}/menu`} className={buttonVariants()}>
              Ver el catálogo
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  const noReads = readsLeft < 1;
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>1. Subí tu carta</CardTitle>
          <CardDescription>
            Hasta {status.maxImages} fotos, o un PDF de hasta {status.maxImages} páginas. De frente, con buena luz y que se lean los precios. Las
            lee un servicio de inteligencia artificial (OpenAI) y no las guardamos.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {pages.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Páginas de la carta">
              {pages.map((p, i) => (
                <li key={p.url} className="relative">
                  <a href={p.url} target="_blank" rel="noreferrer" title="Ver en grande">
                    {/* eslint-disable-next-line @next/next/no-img-element -- foto local, todavía sin subir */}
                    <img src={p.url} alt={`Página ${i + 1}`} className="h-28 rounded-md border object-contain" />
                  </a>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setPages(pages.filter((x) => x !== p))}
                    aria-label={`Quitar la página ${i + 1}`}
                    className="absolute -top-1.5 -right-1.5 rounded-full border bg-background p-1 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {pages.length < status.maxImages && (
              <label
                className={cn(
                  buttonVariants({ variant: pages.length > 0 ? "outline" : "default" }),
                  "cursor-pointer focus-within:ring-3 focus-within:ring-ring/50",
                  busy && "pointer-events-none opacity-60",
                )}
              >
                <Camera aria-hidden /> {busy === "preparing" ? "Preparando…" : pages.length > 0 ? "Agregar otra" : "Elegir fotos o PDF"}
                <input
                  type="file"
                  multiple
                  disabled={busy !== null}
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="sr-only"
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = "";
                    void onFiles(files);
                  }}
                />
              </label>
            )}
            {pages.length > 0 && !rows && (
              <Button onClick={() => void read(false)} disabled={busy !== null || noReads}>
                <ScanText aria-hidden /> Leer la carta
              </Button>
            )}
            {pages.length > 0 && rows && (
              <Button variant="outline" onClick={() => void read(false)} disabled={busy !== null || noReads}>
                <ScanText aria-hidden /> Leer de nuevo
              </Button>
            )}
            {pages.length > 0 && (rows || error) && (
              <Button variant="outline" onClick={() => void read(true)} disabled={busy !== null || readsLeft < status.detailReads}>
                Leer con más detalle (usa {status.detailReads} lecturas)
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {noReads
              ? "Ya usaste todas las lecturas de hoy. Mañana se renuevan."
              : `${readsLeft === 1 ? "Te queda 1 lectura" : `Te quedan ${readsLeft} lecturas`} hoy.`}
            {rows && !noReads && " Volver a leer reemplaza las filas de abajo."}
          </p>
          {busy === "reading" && (
            <p role="status" className="flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Leyendo la carta. Puede tardar más de un minuto; no cierres esta página.
            </p>
          )}
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {rows && <Review rows={rows} plan={plan} busy={busy} changeRow={changeRow} onCommit={() => void commit()} />}
    </div>
  );
}

const FIELD = "h-8 min-w-0";

function Review({
  rows,
  plan,
  busy,
  changeRow,
  onCommit,
}: {
  rows: PhotoRow[];
  plan: Plan | null;
  busy: Busy;
  changeRow: (key: number, update: (row: PhotoRow) => PhotoRow, wait?: number) => void;
  onCommit: () => void;
}) {
  const fresh = plan !== null && plan.signature === signatureOf(rows);
  const toApply = plan ? plan.summary.create + plan.summary.update : 0;
  const toReview = rows.filter((r) => r.review && !r.include).length;
  const nothing = rows.every((r) => !r.include);
  return (
    <Card>
      <CardHeader>
        <CardTitle>2. Revisá y confirmá</CardTitle>
        <CardDescription className="grid gap-2">
          <span>Compará los precios con tu carta y corregí lo que haga falta. No se publica nada hasta que confirmes.</span>
          <span className="flex flex-wrap gap-2">
            <Badge>{rows.length} leídos</Badge>
            {toReview > 0 && <Badge variant="destructive">{toReview} para revisar</Badge>}
            {plan && !nothing && (
              <>
                <Badge variant="secondary">{plan.summary.create} nuevos</Badge>
                {plan.summary.update > 0 && <Badge variant="secondary">{plan.summary.update} se actualizan</Badge>}
                {plan.summary.error > 0 && <Badge variant="destructive">{plan.summary.error} con error</Badge>}
              </>
            )}
          </span>
          {toReview > 0 && <span>Los marcados para revisar no se cargan hasta que los corrijas o los tildes.</span>}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ul className="grid divide-y rounded-lg border" aria-label="Productos leídos">
          {rows.map((r) => {
            const result = r.include ? plan?.byKey.get(r.key) : undefined;
            const label = r.name || `Fila ${r.key + 1}`;
            const disabled = busy !== null;
            const edit = (patch: Parameters<typeof editPhotoRow>[1]) => changeRow(r.key, (row) => editPhotoRow(row, patch), 600);
            return (
              <li key={r.key} className="flex gap-3 p-3">
                <input
                  type="checkbox"
                  checked={r.include}
                  disabled={disabled}
                  onChange={(e) => {
                    const include = e.target.checked;
                    changeRow(r.key, (row) => ({ ...row, include }));
                  }}
                  aria-label={`Cargar ${label}`}
                  className="mt-2 size-4 shrink-0 accent-primary"
                />
                <div className={cn("grid min-w-0 flex-1 gap-1.5", !r.include && !r.review && "opacity-60")}>
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_7rem_minmax(0,1fr)]">
                    <Input value={r.name} disabled={disabled} onChange={(e) => edit({ name: e.target.value })} aria-label="Nombre" className={FIELD} />
                    <Input
                      value={r.price}
                      disabled={disabled}
                      inputMode="decimal"
                      placeholder="Precio"
                      onChange={(e) => edit({ price: e.target.value })}
                      aria-label={`Precio de ${label}`}
                      className={cn(FIELD, "tabular-nums")}
                    />
                    <Input
                      value={r.section}
                      disabled={disabled}
                      placeholder="Sección"
                      onChange={(e) => edit({ section: e.target.value })}
                      aria-label={`Sección de ${label}`}
                      className={FIELD}
                    />
                  </div>
                  <Input
                    value={r.description}
                    disabled={disabled}
                    placeholder="Descripción (opcional)"
                    onChange={(e) => edit({ description: e.target.value })}
                    aria-label={`Descripción de ${label}`}
                    className={cn(FIELD, "text-muted-foreground")}
                  />
                  {r.catalog && (
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={r.withCatalog}
                        disabled={disabled}
                        onChange={(e) => {
                          const on = e.target.checked;
                          changeRow(r.key, (row) => applyCatalogItem(row, on));
                        }}
                        className="size-4 accent-primary"
                      />
                      {r.catalog.imageUrl && (
                        // eslint-disable-next-line @next/next/no-img-element -- sugerencia externa, solo vista previa
                        <img src={r.catalog.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-8 rounded border bg-white object-contain" />
                      )}
                      <span>
                        Usar {r.catalog.imageUrl ? "el nombre, el código y la foto" : "el nombre y el código"} del catálogo de Pedilo. En la carta: «
                        {r.readName}»
                      </span>
                    </label>
                  )}
                  {r.review && !r.edited && <p className="text-xs font-medium text-destructive">Revisar: {r.review}</p>}
                  {result && result.problems.length > 0 && <p className="text-xs text-destructive">{result.problems.join(" · ")}</p>}
                  {result?.action === "update" && (
                    <p className="text-xs text-muted-foreground">
                      {result.restores ? "Estaba eliminado: vuelve a la venta." : "Ya lo tenés cargado: se actualiza."}
                    </p>
                  )}
                  {result?.action === "unchanged" && <p className="text-xs text-muted-foreground">Ya está cargado igual.</p>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={onCommit} disabled={busy !== null || !fresh || toApply === 0}>
            {busy === "importing"
              ? "Cargando…"
              : nothing || (fresh && toApply === 0)
                ? "No hay nada para cargar"
                : !fresh
                  ? "Revisando…"
                  : `Cargar ${toApply} ${toApply === 1 ? "producto" : "productos"}`}
          </Button>
          {fresh && plan.summary.error > 0 && toApply > 0 && (
            <span className="text-sm text-muted-foreground">Las filas con error no se cargan.</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
