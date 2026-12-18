"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * Copiar un dato (código, teléfono) con un clic. El ícono pasa a tilde con un cruce corto y algo de
 * blur, para que se lea como un cambio de estado y no como dos íconos encimados.
 */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const icon = "absolute inset-0 m-auto size-3.5 transition-[opacity,filter,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-opacity";
  return (
    <button
      type="button"
      aria-label={copied ? "Copiado" : label}
      title={label}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-[color,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.94]"
    >
      <Copy aria-hidden className={cn(icon, copied && "scale-75 opacity-0 blur-[2px]")} />
      <Check aria-hidden className={cn(icon, "text-emerald-600", !copied && "scale-75 opacity-0 blur-[2px]")} />
    </button>
  );
}
