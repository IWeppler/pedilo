import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const percentFmt = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 1 });
export const numberFmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : percentFmt.format(v));
export const num = (v: number | null | undefined) => (v === null || v === undefined ? "—" : numberFmt.format(v));

/**
 * Indicador. Con `previous`, muestra la variación contra el período anterior de igual duración;
 * con `hint`, una aclaración en su lugar.
 */
export function Kpi({
  label,
  value,
  current,
  previous,
  hint,
  action,
}: {
  label: string;
  value: string;
  current?: number | null;
  previous?: number | null;
  hint?: ReactNode;
  /** Un botón dentro de la tarjeta. */
  action?: ReactNode;
}) {
  const compare = previous !== undefined;
  const delta = current != null && previous != null && previous > 0 ? (current - previous) / previous : null;
  return (
    <Card>
      <CardContent className="grid gap-1">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        <span className="text-xs text-muted-foreground">
          {!compare ? (
            hint
          ) : delta === null ? (
            "Sin datos del período anterior"
          ) : (
            <>
              <span className={cn("font-medium", delta > 0 && "text-emerald-600", delta < 0 && "text-destructive")}>
                {delta > 0 ? "+" : ""}
                {percentFmt.format(delta)}
              </span>{" "}
              vs. período anterior
            </>
          )}
        </span>
        {action && <div className="mt-2">{action}</div>}
      </CardContent>
    </Card>
  );
}

export function KpiRow({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("grid grid-cols-2 gap-3 max-lg:*:last:odd:col-span-2 lg:grid-cols-4", className)}>{children}</div>;
}
