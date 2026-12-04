"use client";

import { LoaderCircle, Printer } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  type AutoPrint,
  type PaperWidth,
  type PrintKind,
  printOrder,
  savePrintSettings,
  usePrintSettings,
} from "@/lib/print";
import { cn } from "@/lib/utils";

/** Botón de la tarjeta: imprime en la térmica sin salir del tablero. */
export function PrintButton({
  merchantId,
  orderId,
  kind,
  label,
}: {
  merchantId: string;
  orderId: string;
  kind: PrintKind;
  label: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="grid gap-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await printOrder(merchantId, orderId, kind);
          } catch {
            setError("No se pudo imprimir. Probá de nuevo.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : <Printer aria-hidden />}
        {label}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

const WIDTHS: Array<{ value: PaperWidth; label: string }> = [
  { value: "80", label: "80 mm" },
  { value: "58", label: "58 mm" },
];

const AUTO: Array<{ value: AutoPrint; label: string; hint: string }> = [
  { value: "none", label: "Nada", hint: "Imprimís desde cada pedido" },
  { value: "kitchen", label: "La comanda", hint: "Para la cocina, sin precios" },
  { value: "both", label: "Comanda y ticket", hint: "El ticket va en la bolsa" },
];

/**
 * Ajustes de impresión de este equipo: ancho del rollo y qué sale solo al aceptar un pedido.
 * Se guardan en el navegador porque la impresora está enchufada a esta computadora.
 */
export function PrintSettingsButton() {
  const settings = usePrintSettings();
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" variant="outline" size="sm" />}>
        <Printer aria-hidden /> Impresora
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-4">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Ancho del papel</legend>
          <div className="inline-flex w-fit rounded-lg bg-muted p-1">
            {WIDTHS.map((w) => (
              <button
                key={w.value}
                type="button"
                aria-pressed={settings.width === w.value}
                onClick={() => savePrintSettings({ ...settings, width: w.value })}
                className={cn(
                  "rounded-md px-3 py-1 text-sm font-medium",
                  settings.width === w.value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {w.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="grid gap-1">
          <legend className="mb-2 text-sm font-medium">Al aceptar un pedido, imprimir</legend>
          {AUTO.map((a) => (
            <label key={a.value} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 hover:bg-muted">
              <input
                type="radio"
                name="auto-print"
                className="mt-1"
                checked={settings.auto === a.value}
                onChange={() => savePrintSettings({ ...settings, auto: a.value })}
              />
              <span className="grid">
                <span className="text-sm">{a.label}</span>
                <span className="text-xs text-muted-foreground">{a.hint}</span>
              </span>
            </label>
          ))}
          <p className="mt-1 text-xs text-muted-foreground">Los programados se imprimen cuando los empezás.</p>
        </fieldset>

        <div className="grid gap-1 rounded-md bg-muted p-2.5 text-xs">
          <p className="font-medium">Para que imprima sin preguntar</p>
          <p className="text-muted-foreground">
            Poné la térmica como impresora predeterminada y abrí el panel con un acceso directo de Chrome que termine en{" "}
            <code className="rounded bg-background px-1 font-mono">--kiosk-printing</code>. Así la comanda sale sola, sin
            el cuadro de imprimir.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
