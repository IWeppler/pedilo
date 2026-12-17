import { formatARSWhole, GOAL_METRIC_LABELS, type GoalMetric, goalStatusLabel, goalUnit, lowerIsBetter } from "@pedilo/domain";
import { Check, CircleAlert, CircleDashed, TrendingUp } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import type { Goal, Stage } from "./stage-type";

const number = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 0 });
const show = (metric: GoalMetric, value: number) =>
  ({ percent: () => percent.format(value), money: () => formatARSWhole(Math.round(value)), number: () => number.format(value) })[goalUnit(metric)]();

const STATUS = {
  MET: { icon: Check, className: "text-(--pedilo-success)" },
  CLOSE: { icon: TrendingUp, className: "text-foreground" },
  ALERT: { icon: CircleAlert, className: "text-destructive" },
  NO_DATA: { icon: CircleDashed, className: "text-muted-foreground" },
} as const;

/** Las metas son también los criterios para avanzar: se muestran una sola vez. */
export function Goals({ stage }: { stage: Stage }) {
  const started = stage.state !== "PLANNED";
  const met = stage.goals.filter((g) => g.status === "MET").length;
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-base font-medium">Metas para avanzar</h2>
        {started && stage.goals.length > 0 && (
          <p className="text-sm text-muted-foreground tabular-nums">
            {stage.state === "DONE" ? "Se cumplieron" : "Se cumplen"} {met} de {stage.goals.length}
          </p>
        )}
      </div>
      {stage.goals.length === 0 ? (
        <p className="rounded-xl border px-4 py-8 text-center text-sm text-muted-foreground">Esta etapa no tiene metas.</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
          {stage.goals.map((g) => (
            <GoalCard key={g.metric} goal={g} started={started} done={stage.state === "DONE"} />
          ))}
        </ul>
      )}
    </section>
  );
}

function GoalCard({ goal: g, started, done }: { goal: Goal; started: boolean; done: boolean }) {
  const { icon: Icon, className } = STATUS[g.status];
  const lower = lowerIsBetter(g.metric);
  const target = `${show(g.metric, g.goal)} ${lower ? "o menos" : "o más"}`;
  return (
    <li className="grid">
      <Card>
        <CardContent className="flex flex-1 flex-col gap-2">
          <h3 className="flex-1 text-muted-foreground">{GOAL_METRIC_LABELS[g.metric]}</h3>
          {started ? (
            <>
              <p className="text-2xl font-semibold tabular-nums">{g.value === null ? "–" : show(g.metric, g.value)}</p>
              {!lower && (
                <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-chart-1" style={{ width: `${g.goal > 0 ? Math.min(100, ((g.value ?? 0) / g.goal) * 100) : 100}%` }} />
                </div>
              )}
              <p className="text-xs text-muted-foreground">Meta: {target}</p>
              <p className={cn("flex items-center gap-1.5 text-xs font-medium", className)}>
                <Icon className="size-3.5 shrink-0" aria-hidden />
                {goalStatusLabel(g.status, done)}
              </p>
            </>
          ) : (
            <p className="text-lg font-semibold tabular-nums">{target}</p>
          )}
        </CardContent>
      </Card>
    </li>
  );
}
