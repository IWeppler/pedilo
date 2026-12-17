"use client";

import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

/** Panel al costado: se abre encima de la página para no perder el lugar. */
export function SidePanel({
  open,
  onOpenChange,
  title,
  subtitle,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  subtitle?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30 transition-opacity duration-300 ease-out data-ending-style:opacity-0 data-ending-style:duration-200 data-starting-style:opacity-0" />
        {/* Sale más rápido de lo que entra. Con movimiento reducido, solo aparece. */}
        <Dialog.Popup className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-background text-sm shadow-xl outline-none transition-[translate,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:translate-x-full data-ending-style:duration-200 data-starting-style:translate-x-full motion-reduce:data-ending-style:translate-x-0 motion-reduce:data-ending-style:opacity-0 motion-reduce:data-starting-style:translate-x-0 motion-reduce:data-starting-style:opacity-0">
          <header className="flex items-start justify-between gap-4 border-b p-5">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold tracking-tight break-words">{title}</Dialog.Title>
              {subtitle && <p className="break-words text-muted-foreground">{subtitle}</p>}
            </div>
            <Dialog.Close render={<Button variant="ghost" size="icon" aria-label="Cerrar" className="max-sm:size-11" />}>
              <X aria-hidden />
            </Dialog.Close>
          </header>
          <div className="grid flex-1 content-start gap-6 overflow-y-auto overscroll-contain p-5">{children}</div>
          {footer && <footer className="border-t p-5">{footer}</footer>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
