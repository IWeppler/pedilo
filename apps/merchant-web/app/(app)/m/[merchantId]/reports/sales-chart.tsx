"use client";

import { useState } from "react";

import { type Bar, BarChart } from "@/components/bar-chart";
import { cn } from "@/lib/utils";

type Grouping = "day" | "week" | "month";
const LABELS: Record<Grouping, string> = { day: "Por día", week: "Por semana", month: "Por mes" };

const monthFmt = new Intl.DateTimeFormat("es-AR", { month: "short", year: "2-digit", timeZone: "UTC" });
const dayFmt = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: "UTC" });
const asDate = (iso: string) => new Date(`${iso}T12:00:00Z`);

/** Lunes de la semana de una fecha `YYYY-MM-DD`. */
function mondayOf(iso: string) {
  const d = asDate(iso);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Ventas del período agrupadas por día, semana (de lunes a domingo) o mes. Las semanas y meses de
 * los bordes pueden estar incompletos: el tooltip dice qué días cubre cada barra.
 */
export function SalesChart({ days }: { days: { date: string; orders: number; salesMinor: number }[] }) {
  const [grouping, setGrouping] = useState<Grouping>(days.length > 62 ? "week" : "day");

  const buckets = new Map<string, { first: string; last: string; orders: number; salesMinor: number }>();
  for (const d of days) {
    const key = grouping === "day" ? d.date : grouping === "week" ? mondayOf(d.date) : d.date.slice(0, 7);
    const b = buckets.get(key) ?? { first: d.date, last: d.date, orders: 0, salesMinor: 0 };
    b.last = d.date;
    b.orders += d.orders;
    b.salesMinor += d.salesMinor;
    buckets.set(key, b);
  }
  const bars: Bar[] = [...buckets.entries()].map(([key, b]) => ({
    key,
    label: grouping === "month" ? monthFmt.format(asDate(`${key}-01`)) : dayFmt.format(asDate(key)),
    value: b.salesMinor,
    detail: `${b.first === b.last ? dayFmt.format(asDate(b.first)) : `Del ${dayFmt.format(asDate(b.first))} al ${dayFmt.format(asDate(b.last))}`} · ${b.orders === 1 ? "1 pedido" : `${b.orders} pedidos`}`,
  }));

  return (
    <div className="grid gap-3">
      <div className="inline-flex w-fit rounded-lg bg-muted p-1" role="group" aria-label="Agrupar">
        {(Object.keys(LABELS) as Grouping[]).map((g) => (
          <button
            key={g}
            type="button"
            aria-pressed={grouping === g}
            onClick={() => setGrouping(g)}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium",
              grouping === g ? "bg-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {LABELS[g]}
          </button>
        ))}
      </div>
      <BarChart bars={bars} kind="money" ariaLabel={`Ventas ${LABELS[grouping].toLowerCase()}`} />
    </div>
  );
}
