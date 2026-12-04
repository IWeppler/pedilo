"use client";

import { useSyncExternalStore } from "react";

/**
 * Impresión de la comanda y el ticket en la térmica del local, sin abrir otra pestaña: la hoja
 * se carga en un iframe oculto y se imprime desde ahí. Con Chrome abierto con --kiosk-printing
 * sale directo en la impresora predeterminada, sin diálogo.
 *
 * El ancho del papel y qué imprimir al aceptar son de cada equipo (la impresora está enchufada
 * ahí), así que se guardan en el navegador y no en la cuenta del comercio.
 */
export type PaperWidth = "58" | "80";
export type AutoPrint = "none" | "kitchen" | "both";
export type PrintKind = "kitchen" | "ticket" | "both";

export type PrintSettings = { width: PaperWidth; auto: AutoPrint };

const KEY = "pedilo:print";
const EVENT = "pedilo:print-settings";
const DEFAULTS: PrintSettings = { width: "80", auto: "none" };

let cachedRaw: string | null | undefined;
let cached: PrintSettings = DEFAULTS;

export function readPrintSettings(): PrintSettings {
  const raw = localStorage.getItem(KEY);
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<PrintSettings>) : {};
    cached = {
      width: parsed.width === "58" ? "58" : "80",
      auto: parsed.auto === "kitchen" || parsed.auto === "both" ? parsed.auto : "none",
    };
  } catch {
    cached = DEFAULTS;
  }
  return cached;
}

export function savePrintSettings(next: PrintSettings) {
  localStorage.setItem(KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange); // otra pestaña del panel la cambió
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function usePrintSettings(): PrintSettings {
  return useSyncExternalStore(subscribe, readPrintSettings, () => DEFAULTS);
}

export function printUrl(merchantId: string, orderId: string, kind: PrintKind, width: PaperWidth) {
  return `/ticket/${merchantId}/${orderId}?kind=${kind}&w=${width}`;
}

/**
 * Imprime una hoja en un iframe oculto. «both» va en una sola impresión, con un corte de página
 * entre la comanda y el ticket (la térmica corta entre hojas).
 */
export function printOrder(merchantId: string, orderId: string, kind: PrintKind): Promise<void> {
  const { width } = readPrintSettings();
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    // Fuera de la vista pero con tamaño: con display:none algunos navegadores imprimen en blanco.
    Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      // Un rato después: en Firefox y Safari print() vuelve antes de que se mande el trabajo.
      window.setTimeout(() => frame.remove(), 1_000);
    };
    frame.addEventListener("load", async () => {
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc?.querySelector("[data-print-ready]")) {
        cleanup();
        reject(new Error("No se pudo cargar el pedido para imprimir"));
        return;
      }
      try {
        await doc.fonts.ready;
        win.addEventListener("afterprint", cleanup, { once: true });
        win.focus();
        win.print();
        resolve();
      } catch (err) {
        reject(err instanceof Error ? err : new Error("No se pudo imprimir"));
      } finally {
        window.setTimeout(cleanup, 60_000);
      }
    });
    frame.src = `${printUrl(merchantId, orderId, kind, width)}&embed=1`;
    document.body.append(frame);
  });
}
