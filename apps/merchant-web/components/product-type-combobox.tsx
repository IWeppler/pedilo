"use client";

import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronsUpDown, X } from "lucide-react";

import { Input } from "@/components/ui/input";

/** Un tipo de producto para elegir: su nombre y el grupo al que pertenece. */
export interface TypeOption {
  id: string;
  name: string;
  group: string | null;
}

/** Sin tildes ni mayúsculas, para que «cafe» encuentre «Café». */
const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Tipo de producto con búsqueda (ADR 0027): son muchos para una lista desplegable. Busca por el
 * nombre y por el grupo, así «bebidas» muestra todas las bebidas.
 */
export function ProductTypeCombobox({
  id,
  options,
  value,
  onChange,
  describedBy,
}: {
  id: string;
  options: TypeOption[];
  /** Id elegido, o "" sin elegir. */
  value: string;
  onChange: (id: string) => void;
  describedBy?: string;
}) {
  const selected = options.find((o) => o.id === value) ?? null;
  return (
    <Combobox.Root
      items={options}
      value={selected}
      onValueChange={(o) => onChange(o?.id ?? "")}
      itemToStringLabel={(o) => o.name}
      isItemEqualToValue={(a, b) => a.id === b.id}
      filter={(o, query) => {
        const q = normalize(query.trim());
        return !q || normalize(o.name).includes(q) || normalize(o.group ?? "").includes(q);
      }}
      openOnInputClick
      autoHighlight
    >
      <div className="relative">
        <Combobox.Input
          id={id}
          aria-describedby={describedBy}
          placeholder="Buscá: hamburguesas, gaseosas, helado…"
          render={<Input className="pr-16" />}
        />
        <div className="absolute inset-y-0 right-1 flex items-center">
          {selected && (
            <Combobox.Clear
              aria-label="Quitar el tipo de producto"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-[color,background-color,scale] duration-150 ease-out hover:bg-muted hover:text-foreground active:scale-[0.97] pointer-coarse:size-9"
            >
              <X className="size-4" aria-hidden />
            </Combobox.Clear>
          )}
          <Combobox.Trigger
            aria-label="Ver todos los tipos"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-[color,background-color,scale] duration-150 ease-out hover:bg-muted hover:text-foreground active:scale-[0.97] pointer-coarse:size-9"
          >
            <ChevronsUpDown className="size-4" aria-hidden />
          </Combobox.Trigger>
        </div>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="z-50">
          {/* Sale del campo, y se cierra más rápido de lo que abre. */}
          <Combobox.Popup className="max-h-[min(20rem,var(--available-height))] w-(--anchor-width) origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 transition-[scale,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-[0.97] data-starting-style:opacity-0 motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100">
            <Combobox.Empty className="px-2 py-2 text-muted-foreground empty:p-0">No hay un tipo con ese nombre. Probá con otra palabra o elegí el más parecido.</Combobox.Empty>
            <Combobox.List>
              {(o: TypeOption) => (
                <Combobox.Item
                  key={o.id}
                  value={o}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none select-none data-highlighted:bg-muted pointer-coarse:py-2.5"
                >
                  <span className="flex size-4 shrink-0 items-center">
                    <Combobox.ItemIndicator>
                      <Check className="size-4" aria-hidden />
                    </Combobox.ItemIndicator>
                  </span>
                  <span className="min-w-0 flex-1 truncate">{o.name}</span>
                  {o.group && <span className="shrink-0 text-xs text-muted-foreground">{o.group}</span>}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
