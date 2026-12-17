"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useTransition } from "react";

import { NativeSelect } from "@/components/native-select";
import { Input } from "@/components/ui/input";

const WAIT_MS = 250;

/** Busca mientras se escribe. El filtro queda en la dirección: se puede volver atrás y recargar. */
export function ListFilters({
  path,
  q,
  label,
  placeholder,
  selects = [],
  children,
}: {
  path: string;
  q: string;
  label: string;
  placeholder: string;
  /** `all`: cómo se lee cuando no filtra. */
  selects?: { name: string; label: string; all: string; value: string; options: [value: string, label: string][] }[];
  /** Un botón al final de la fila. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [pending, startTransition] = useTransition();
  useEffect(() => () => clearTimeout(timer.current), []);

  function apply() {
    clearTimeout(timer.current);
    if (!form.current) return;
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(form.current)) if (String(value).trim()) query.set(key, String(value).trim());
    startTransition(() => router.replace(`${path}?${query}`, { scroll: false }));
  }

  return (
    <form
      ref={form}
      role="search"
      aria-busy={pending}
      className="flex flex-wrap gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <div className="relative min-w-0 flex-1 basis-64">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          name="q"
          aria-label={label}
          placeholder={placeholder}
          className="pl-8 max-sm:h-11"
          maxLength={80}
          defaultValue={q}
          onChange={() => {
            clearTimeout(timer.current);
            timer.current = setTimeout(apply, WAIT_MS);
          }}
        />
      </div>
      {selects.map((select) => (
        <div key={select.name} className="w-48 max-sm:w-full">
          <NativeSelect name={select.name} aria-label={select.label} className="max-sm:h-11" defaultValue={select.value} onChange={apply}>
            <option value="">{select.all}</option>
            {select.options.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </NativeSelect>
        </div>
      ))}
      {children}
    </form>
  );
}
