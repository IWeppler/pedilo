import type { LaunchProgress } from "@pedilo/api-client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { shortDate } from "@/lib/day";

const BAR_PX = 96;
/** Más semanas que estas no entran con todas sus fechas en un celular. */
const ALL_LABELS = 6;

/** Cuánto hubo cada semana, la actual al final. */
export function Weeks({ title, description, weeks }: { title: string; description: string; weeks: LaunchProgress["weeks"] }) {
  const top = Math.max(1, ...weeks.map((w) => w.total));
  const skips = weeks.length > ALL_LABELS;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>{title}</h3>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="grid auto-cols-fr grid-flow-col items-end gap-0.5 text-center text-xs tabular-nums sm:gap-2">
          {weeks.map((w, i) => (
            <li key={w.week} className="grid justify-items-center gap-1" title={`Semana del ${shortDate(w.week)}: ${w.total}`}>
              <span className="font-medium">{w.total || ""}</span>
              <span aria-hidden className="w-full max-w-6 rounded-t-sm bg-chart-1" style={{ height: (w.total / top) * BAR_PX }} />
              {/* Se ve una fecha de cada dos, contando desde la semana actual. */}
              <span className={`w-full border-t pt-1 whitespace-nowrap ${skips && (weeks.length - i) % 2 === 0 ? "text-transparent" : "text-muted-foreground"}`}>
                {shortDate(w.week)}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
