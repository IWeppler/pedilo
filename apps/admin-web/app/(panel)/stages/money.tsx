import { formatARSWhole } from "@pedilo/domain";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import type { Stage } from "./stage-type";

/** Todo lo que cuesta la etapa: lo que pone la inversión y lo que ponés vos. */
export function Money({ stage }: { stage: Stage }) {
  const started = stage.state !== "PLANNED";
  const spent = stage.spentMinor + stage.ownSpentMinor;
  const budget = stage.budgetMinor + stage.ownMinor;
  const over = spent > budget;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Plata</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        {started ? (
          <>
            <p>
              <span className="text-2xl font-semibold">{formatARSWhole(spent)}</span> <span className="text-muted-foreground">gastados</span>
            </p>
            <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full", over ? "bg-destructive" : "bg-chart-1")} style={{ width: `${over ? 100 : budget && (spent / budget) * 100}%` }} />
            </div>
            <p className={over ? "text-destructive" : "text-muted-foreground"}>
              {budget === 0 && !over
                ? "Esta etapa no tiene presupuesto"
                : over
                  ? `${formatARSWhole(spent - budget)} más que los ${formatARSWhole(budget)} previstos`
                  : `de ${formatARSWhole(budget)} previstos`}
            </p>
            <p className="text-muted-foreground">Entraron {formatARSWhole(stage.incomeMinor)}</p>
          </>
        ) : budget > 0 ? (
          <p>
            <span className="text-2xl font-semibold">{formatARSWhole(budget)}</span> <span className="text-muted-foreground">previstos</span>
          </p>
        ) : (
          <p className="text-muted-foreground">Esta etapa no tiene presupuesto.</p>
        )}
        {stage.ownMinor > 0 && (
          <p className="text-muted-foreground">{started ? `Vos pusiste ${formatARSWhole(stage.ownSpentMinor)}` : `Vos ponés ${formatARSWhole(stage.ownMinor)}`}</p>
        )}
      </CardContent>
    </Card>
  );
}
