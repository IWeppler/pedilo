"use client";

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";

import { cn } from "@/lib/utils";

export type BoardColumn = { key: string; title: string; dot: string; count: number };

/**
 * Tablero de pedidos. En pantallas chicas (una columna) cada etapa es una pestaña con su contador,
 * en vez de una lista larga donde «Listos» queda abajo de todo; desde dos columnas se ven todas.
 * Abre en «Nuevos» si hay pedidos nuevos, y vuelve ahí sola cuando entra uno.
 * Sin animación al cambiar: se usa decenas de veces por turno.
 */
export function BoardTabs({ columns, panels }: { columns: BoardColumn[]; panels: ReactNode[] }) {
  const newCount = columns[0]?.count ?? 0;
  const firstWithOrders = columns.find((c) => c.count > 0)?.key ?? columns[0]!.key;
  const [active, setActive] = useState(newCount > 0 ? columns[0]!.key : firstWithOrders);
  // Entró un pedido nuevo: se pasa a «Nuevos» (ajuste de estado durante el render, sin efecto).
  const [lastNew, setLastNew] = useState(newCount);
  if (newCount !== lastNew) {
    setLastNew(newCount);
    if (newCount > lastNew) setActive(columns[0]!.key);
  }
  const boardRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const select = (key: string) => {
    setActive(key);
    // Si se había bajado por una columna larga, la otra arranca desde arriba.
    const board = boardRef.current;
    if (board && board.getBoundingClientRect().top < 0) board.scrollIntoView({ block: "start" });
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + columns.length) % columns.length;
    select(columns[next]!.key);
    tabRefs.current[next]?.focus();
  };

  return (
    <div ref={boardRef} className="@container scroll-mt-14">
      <div
        role="tablist"
        aria-label="Etapas del pedido"
        className="sticky top-14 z-20 mb-3 grid grid-cols-4 gap-1 rounded-lg bg-muted p-1 @3xl:hidden"
      >
        {columns.map((c, i) => {
          const selected = c.key === active;
          return (
            <button
              key={c.key}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${c.key}`}
              aria-selected={selected}
              aria-controls={`panel-${c.key}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(c.key)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                "grid justify-items-center gap-0.5 rounded-md px-1 py-1.5 text-xs font-medium transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.97]",
                selected ? "bg-background" : "text-muted-foreground",
              )}
            >
              <span className="flex items-center gap-1.5 text-base font-semibold tabular-nums">
                <span className={cn("size-2 rounded-full", c.dot)} aria-hidden />
                {c.count}
              </span>
              <span className="truncate">{c.title}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 items-start gap-5 @3xl:grid-cols-2 @[56rem]:grid-cols-4 @[56rem]:gap-3">
        {columns.map((c, i) => (
          <div
            key={c.key}
            id={`panel-${c.key}`}
            role="tabpanel"
            aria-labelledby={`tab-${c.key}`}
            className={cn(
              "grid-cols-1",
              c.key === active ? "grid" : "hidden",
              // Con dos columnas, las vacías no ocupan lugar; con cuatro se ven todas.
              c.count === 0 ? "@3xl:hidden @[56rem]:grid" : "@3xl:grid",
            )}
          >
            {panels[i]}
          </div>
        ))}
      </div>
    </div>
  );
}
