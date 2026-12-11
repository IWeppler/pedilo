"use client";

import { formatARS } from "@pedilo/domain";
import {
  type Cell,
  type ColumnMapping,
  guessMapping,
  IMPORT_FIELDS,
  IMPORT_TEMPLATE_CSV,
  type ImportField,
  looksLikeHeader,
  parseCsv,
  toImportRows,
} from "@pedilo/web-utils";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import Link from "next/link";
import posthog from "posthog-js";
import { useMemo, useState, useTransition } from "react";

import { NativeSelect } from "@/components/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import { importCatalog, type ImportResult } from "../actions";

const MAX_ROWS = 2000;
const PREVIEW_ROWS = 300;

const ACTION_LABEL = {
  create: { label: "Nuevo", variant: "default" },
  update: { label: "Se actualiza", variant: "secondary" },
  unchanged: { label: "Sin cambios", variant: "outline" },
  error: { label: "Con error", variant: "destructive" },
} as const;

/**
 * Importar el catálogo desde una planilla (ADR 0041): subir CSV o Excel → elegir qué columna es
 * cada dato → vista previa con lo que va a pasar en cada fila → importar.
 */
export function ImportWizard({ merchantId }: { merchantId: string }) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [table, setTable] = useState<Cell[][] | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [pending, startTransition] = useTransition();

  const columns = useMemo(() => {
    if (!table) return [];
    const width = Math.max(...table.slice(0, 50).map((r) => r.length));
    return Array.from({ length: width }, (_, i) => {
      const head = hasHeader ? String(table[0]?.[i] ?? "").trim() : "";
      return { index: i, label: head || `Columna ${columnLetter(i)}` };
    });
  }, [table, hasHeader]);

  const rows = useMemo(
    () => (table && mapping ? toImportRows(table, mapping, hasHeader) : []),
    [table, mapping, hasHeader],
  );
  const missing = mapping ? IMPORT_FIELDS.filter((f) => f.required && mapping[f.field] === null) : [];

  const runPreview = (nextRows = rows, nextMapping = mapping) => {
    setPreview(null);
    setError(null);
    if (!nextMapping || IMPORT_FIELDS.some((f) => f.required && nextMapping[f.field] === null)) return;
    if (nextRows.length === 0) return setError("La planilla no tiene filas con datos.");
    if (nextRows.length > MAX_ROWS) {
      return setError(`La planilla tiene ${nextRows.length} filas. Se pueden importar hasta ${MAX_ROWS} por vez: dividila en partes.`);
    }
    startTransition(async () => {
      const res = await importCatalog(merchantId, nextRows, true);
      if ("error" in res) setError(res.error);
      else setPreview(res.result);
    });
  };

  const onFile = async (file: File) => {
    setError(null);
    setPreview(null);
    setDone(null);
    try {
      let data: Cell[][];
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import("read-excel-file/browser");
        data = (await readSheet(file)) as Cell[][];
      } else if (/\.(csv|txt)$/i.test(file.name)) {
        data = parseCsv(await file.text());
      } else {
        return setError("Subí un archivo .xlsx (Excel) o .csv. Si tenés un .xls viejo, abrilo y guardalo como .xlsx.");
      }
      const header = data[0] ? looksLikeHeader(data[0]) : false;
      const guessed = header ? guessMapping(data[0]!) : emptyMapping();
      setFileName(file.name);
      setTable(data);
      setHasHeader(header);
      setMapping(guessed);
      runPreview(toImportRows(data, guessed, header), guessed);
    } catch {
      setError("No pudimos leer el archivo. Revisá que sea una planilla .xlsx o .csv.");
    }
  };

  const setField = (field: ImportField, value: string) => {
    if (!mapping) return;
    const index = value === "" ? null : Number(value);
    // Una columna, un dato: si ya estaba asignada a otro, se libera.
    const next = { ...mapping };
    for (const f of IMPORT_FIELDS) if (index !== null && next[f.field] === index) next[f.field] = null;
    next[field] = index;
    setMapping(next);
    if (table) runPreview(toImportRows(table, next, hasHeader), next);
  };

  const toggleHeader = (value: boolean) => {
    setHasHeader(value);
    if (table && mapping) runPreview(toImportRows(table, mapping, value), mapping);
  };

  const commit = () =>
    startTransition(async () => {
      setError(null);
      const res = await importCatalog(merchantId, rows, false);
      if ("error" in res) setError(res.error);
      else {
        setDone(res.result);
        setPreview(null);
        posthog.capture("catalog_imported", {
          created_count: res.result.summary.create,
          updated_count: res.result.summary.update,
          unchanged_count: res.result.summary.unchanged,
          skipped_error_count: res.result.summary.error,
          new_section_count: res.result.summary.newSections.length,
        });
      }
    });

  const reset = () => {
    setFileName(null);
    setTable(null);
    setMapping(null);
    setPreview(null);
    setDone(null);
    setError(null);
  };

  if (done) {
    const s = done.summary;
    return (
      <Card>
        <CardHeader>
          <CardTitle>Listo</CardTitle>
          <CardDescription>
            {s.create} {s.create === 1 ? "producto nuevo" : "productos nuevos"} y {s.update}{" "}
            {s.update === 1 ? "actualizado" : "actualizados"}
            {s.newSections.length > 0 && `, en ${s.newSections.length} ${s.newSections.length === 1 ? "sección nueva" : "secciones nuevas"}`}
            .{s.error > 0 && ` ${s.error} ${s.error === 1 ? "fila con error quedó" : "filas con error quedaron"} afuera.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Link href={`/m/${merchantId}/menu`} className={buttonVariants()}>
            Ver el catálogo
          </Link>
          <Button variant="outline" onClick={reset}>
            Importar otra planilla
          </Button>
        </CardContent>
      </Card>
    );
  }

  const results = preview?.rows ?? [];
  const shown = (onlyProblems ? results.filter((r) => r.action === "error") : results).slice(0, PREVIEW_ROWS);
  const toApply = preview ? preview.summary.create + preview.summary.update : 0;

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>1. Elegí la planilla</CardTitle>
          <CardDescription>
            Excel (.xlsx) o CSV, con una fila por producto. Necesitamos al menos el nombre y el precio de venta;
            el código de barras, la sección y la descripción son opcionales. Si un producto ya está cargado (mismo
            código o mismo nombre), se actualiza su precio en vez de duplicarlo.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <label className={cn(buttonVariants(), "cursor-pointer", pending && "pointer-events-none opacity-60")}>
            <Upload /> {fileName ? "Elegir otra" : "Elegir archivo"}
            <input
              type="file"
              accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onFile(file);
                e.target.value = "";
              }}
            />
          </label>
          {fileName ? (
            <span className="flex items-center gap-1.5 text-sm">
              <FileSpreadsheet className="size-4 text-muted-foreground" /> {fileName}
            </span>
          ) : (
            <a
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(IMPORT_TEMPLATE_CSV)}`}
              download="pedilo-catalogo-ejemplo.csv"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <Download /> Planilla de ejemplo
            </a>
          )}
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {table && mapping && (
        <Card>
          <CardHeader>
            <CardTitle>2. ¿Qué es cada columna?</CardTitle>
            <CardDescription>
              Lo adivinamos por los títulos; corregí lo que haga falta. Las demás columnas (stock, costo…) no se
              usan.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {IMPORT_FIELDS.map((f) => (
                <label key={f.field} className="grid gap-1 text-sm">
                  <span className="font-medium">
                    {f.label}
                    {f.required ? "" : " (opcional)"}
                  </span>
                  <NativeSelect
                    value={mapping[f.field] ?? ""}
                    onChange={(e) => setField(f.field, e.target.value)}
                    aria-invalid={f.required && mapping[f.field] === null ? true : undefined}
                  >
                    <option value="">{f.required ? "Elegí la columna…" : "No usar"}</option>
                    {columns.map((c) => (
                      <option key={c.index} value={c.index}>
                        {c.label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={hasHeader}
                onChange={(e) => toggleHeader(e.target.checked)}
                className="size-4 accent-primary"
              />
              La primera fila son títulos (no es un producto)
            </label>
            {missing.length > 0 && (
              <p className="text-sm text-destructive">Falta elegir: {missing.map((f) => f.label.toLowerCase()).join(" y ")}.</p>
            )}
          </CardContent>
        </Card>
      )}

      {(preview || (pending && table)) && (
        <Card>
          <CardHeader>
            <CardTitle>3. Revisá y confirmá</CardTitle>
            {preview && (
              <CardDescription className="flex flex-wrap gap-2 pt-1">
                <Badge>{preview.summary.create} nuevos</Badge>
                <Badge variant="secondary">{preview.summary.update} se actualizan</Badge>
                <Badge variant="outline">{preview.summary.unchanged} sin cambios</Badge>
                {preview.summary.error > 0 && <Badge variant="destructive">{preview.summary.error} con error</Badge>}
                {preview.summary.newSections.length > 0 && (
                  <span className="text-xs">Secciones nuevas: {preview.summary.newSections.join(", ")}</span>
                )}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="grid gap-3">
            {!preview ? (
              <p className="text-sm text-muted-foreground">Revisando la planilla…</p>
            ) : (
              <>
                {preview.summary.error > 0 && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={onlyProblems}
                      onChange={(e) => setOnlyProblems(e.target.checked)}
                      className="size-4 accent-primary"
                    />
                    Ver solo las filas con error
                  </label>
                )}
                <div className="max-h-[28rem] overflow-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-2 py-2 font-medium">Fila</th>
                        <th className="px-2 py-2 font-medium">Estado</th>
                        <th className="px-2 py-2 font-medium">Nombre</th>
                        <th className="px-2 py-2 font-medium">Precio</th>
                        <th className="hidden px-2 py-2 font-medium md:table-cell">Código</th>
                        <th className="hidden px-2 py-2 font-medium md:table-cell">Sección</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => {
                        const row = rows[r.index];
                        const a = ACTION_LABEL[r.action];
                        return (
                          <tr key={r.index} className="border-t align-top">
                            <td className="px-2 py-1.5 tabular-nums text-muted-foreground">
                              {r.index + 1 + (hasHeader ? 1 : 0)}
                            </td>
                            <td className="px-2 py-1.5">
                              <Badge variant={a.variant}>{a.label}</Badge>
                              {r.restores && <span className="block text-xs text-muted-foreground">Vuelve a la venta</span>}
                            </td>
                            <td className="px-2 py-1.5">
                              {row?.name || <span className="text-muted-foreground">(vacío)</span>}
                              {r.problems.length > 0 && (
                                <span className="block text-xs text-destructive">{r.problems.join(" · ")}</span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 tabular-nums">
                              {row?.priceMinor != null ? formatARS(row.priceMinor) : "—"}
                            </td>
                            <td className="hidden px-2 py-1.5 tabular-nums md:table-cell">{row?.barcode ?? ""}</td>
                            <td className="hidden px-2 py-1.5 md:table-cell">{r.section ?? ""}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {results.length > PREVIEW_ROWS && !onlyProblems && (
                  <p className="text-xs text-muted-foreground">
                    Se muestran las primeras {PREVIEW_ROWS} filas de {results.length}.
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button onClick={commit} disabled={pending || toApply === 0}>
                    {pending
                      ? "Importando…"
                      : toApply === 0
                        ? "No hay nada para importar"
                        : `Importar ${toApply} ${toApply === 1 ? "producto" : "productos"}`}
                  </Button>
                  {preview.summary.error > 0 && toApply > 0 && (
                    <span className="text-sm text-muted-foreground">Las filas con error se saltean.</span>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

const emptyMapping = (): ColumnMapping => ({ name: null, price: null, barcode: null, section: null, description: null });

/** 0 → A, 25 → Z, 26 → AA (como en Excel). */
function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
