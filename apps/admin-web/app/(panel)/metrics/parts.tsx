import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";

export { Kpi, KpiRow, num, numberFmt, pct, percentFmt } from "@/components/kpi";

/** Período del reporte y una función que arma los filtros con las fechas que resolvió la API. */
export interface TabProps {
  query: { from?: string; to?: string; cityId?: string };
  /** Solo para Uso de IA, que va por mes («2026-12»). */
  month?: string;
  toolbar: (range: { from: string; to: string }) => ReactNode;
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
