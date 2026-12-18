"use client";

import { Dialog } from "@base-ui/react/dialog";
import type { MenuSection } from "@pedilo/api-client";
import { ChevronRight, ListTree, X } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import { NewSectionForm } from "./new-section-form";

/**
 * Las secciones se arman pocas veces: van en un panel al costado, abierto desde un botón junto al
 * filtro de secciones, y no debajo de la tabla. Se abre encima del catálogo para no perder el lugar.
 */
export function SectionsPanel({ merchantId, sections, counts }: { merchantId: string; sections: MenuSection[]; counts: Record<string, number> }) {
  const base = `/m/${merchantId}/menu`;
  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button type="button" variant="outline" className="pointer-coarse:h-11" />}>
        <ListTree aria-hidden /> Secciones
        <span className="text-muted-foreground tabular-nums">{sections.length}</span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30 transition-opacity duration-300 ease-out data-ending-style:opacity-0 data-ending-style:duration-200 data-starting-style:opacity-0" />
        {/* Sale más rápido de lo que entra. Con movimiento reducido, solo aparece. */}
        <Dialog.Popup className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-background text-sm shadow-xl outline-none transition-[translate,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:translate-x-full data-ending-style:duration-200 data-starting-style:translate-x-full motion-reduce:data-ending-style:translate-x-0 motion-reduce:data-ending-style:opacity-0 motion-reduce:data-starting-style:translate-x-0 motion-reduce:data-starting-style:opacity-0">
          <header className="flex items-start justify-between gap-4 border-b p-5">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold tracking-tight">Secciones</Dialog.Title>
              <Dialog.Description className="text-muted-foreground">Ordenan tu menú: Pizzas, Empanadas, Bebidas…</Dialog.Description>
            </div>
            <Dialog.Close render={<Button variant="ghost" size="icon" aria-label="Cerrar" className="max-sm:size-11" />}>
              <X aria-hidden />
            </Dialog.Close>
          </header>
          <div className="grid flex-1 content-start gap-5 overflow-y-auto overscroll-contain p-5">
            <NewSectionForm merchantId={merchantId} />
            {sections.length === 0 ? (
              <p className="text-muted-foreground">Todavía no tenés secciones. Agregá la primera arriba.</p>
            ) : (
              <ul className="-mx-2 grid">
                {sections.map((s) => (
                  <li key={s.id}>
                    <Link
                      href={`${base}/sections/${s.id}`}
                      className="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors duration-150 ease-out hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {s.name}
                        {!s.active && <span className="text-muted-foreground"> · oculta</span>}
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {counts[s.id] ?? 0} {(counts[s.id] ?? 0) === 1 ? "producto" : "productos"}
                      </span>
                      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {sections.length > 0 && <p className="text-xs text-muted-foreground">Tocá una para renombrarla, cambiarla de lugar u ocultarla.</p>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
