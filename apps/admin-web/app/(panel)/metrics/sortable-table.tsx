"use client";

import { formatARS } from "@pedilo/domain";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

type Kind = "text" | "number" | "money" | "percent" | "minutes";
type Value = string | number | null;

export interface Column<K extends string> {
  key: K;
  label: string;
  kind: Kind;
  /** Clases extra de la columna (p. ej. ocultarla en pantallas chicas). */
  className?: string;
}

const numberFmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const percentFmt = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 1 });

function formatValue(value: Value, kind: Kind): string {
  if (value === null) return "—";
  if (kind === "text") return String(value);
  const n = Number(value);
  if (kind === "money") return formatARS(n);
  if (kind === "percent") return percentFmt.format(n);
  if (kind === "minutes") return `${numberFmt.format(n)} min`;
  return numberFmt.format(n);
}

/**
 * Tabla que se ordena tocando el encabezado de una columna (otra vez invierte el orden). Los
 * valores llegan crudos y se formatean acá según el tipo de columna. Los vacíos van siempre al final.
 */
export function SortableTable<K extends string>({
  columns,
  rows,
  rowKey,
  initialSort,
  empty,
}: {
  columns: Column<K>[];
  rows: (Record<K, Value> & Record<string, Value>)[];
  rowKey: string;
  /** Sin orden inicial, las filas quedan como llegan hasta que se toca un encabezado. */
  initialSort?: K;
  empty: string;
}) {
  const [sort, setSort] = useState<{ key: K; desc: boolean } | null>(initialSort ? { key: initialSort, desc: true } : null);

  if (rows.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;

  const sorted = !sort ? rows : [...rows].sort((a, b) => {
    const x = a[sort.key];
    const y = b[sort.key];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "es");
    return sort.desc ? -cmp : cmp;
  });

  return (
    <Table>
      <TableHeader>
        <TableRow>
          {columns.map((c) => {
            const active = sort?.key === c.key;
            const Icon = sort?.desc ? ArrowDown : ArrowUp;
            return (
              <TableHead
                key={c.key}
                className={cn(c.kind !== "text" && "text-right", c.className)}
                aria-sort={active ? (sort?.desc ? "descending" : "ascending") : undefined}
              >
                <button
                  type="button"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    active && "text-foreground",
                  )}
                  // Texto: primero A→Z; números: primero el mayor.
                  onClick={() => setSort({ key: c.key, desc: active ? !sort?.desc : c.kind !== "text" })}
                >
                  {c.label}
                  {active && <Icon className="size-3.5" aria-hidden />}
                </button>
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((row) => (
          <TableRow key={String(row[rowKey])}>
            {columns.map((c, i) => (
              <TableCell key={c.key} className={cn(c.kind !== "text" && "text-right tabular-nums", i === 0 && "font-medium", c.className)}>
                {formatValue(row[c.key], c.kind)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
