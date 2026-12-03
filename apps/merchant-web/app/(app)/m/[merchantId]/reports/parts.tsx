import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const percentFmt = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 1 });
export const numberFmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : percentFmt.format(v));
export const num = (v: number | null | undefined) => (v === null || v === undefined ? "—" : numberFmt.format(v));

/** Comercio, período pedido y una función que arma el selector con las fechas que resolvió la API. */
export interface TabProps {
  merchantId: string;
  query: { from?: string; to?: string };
  toolbar: (range: { from: string; to: string }) => ReactNode;
}

export const PAYMENT_LABELS = { CASH: "Efectivo", TRANSFER: "Transferencia", MERCADO_PAGO: "Mercado Pago" } as const;

/** «3 dic», o «mar 3 dic» con el día de la semana. */
export function formatDay(date: string, withWeekday = false) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("es-AR", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(withWeekday && { weekday: "short" }),
  });
}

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
}: {
  label: string;
  value: string;
  current?: number | null;
  previous?: number | null;
  hint?: ReactNode;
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
      </CardContent>
    </Card>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>;
}

export function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardContent className="grid gap-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}
