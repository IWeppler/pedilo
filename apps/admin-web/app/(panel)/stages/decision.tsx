import { isStageClosed, STAGE_DECISION_LABELS } from "@pedilo/domain";
import Link from "next/link";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { shortDate } from "@/lib/day";

import { DecisionForm } from "./decision-form";
import type { Stage } from "./stage-type";

/** Qué se hace con la etapa según sus metas, y lo que ya se decidió. */
export function Decision({ stage, index, isCurrent, nextName, today }: { stage: Stage; index: number; isCurrent: boolean; nextName: string | null; today: string }) {
  const started = stage.state !== "PLANNED";
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Decisión</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {stage.decisions.length > 0 && (
          <ul className="grid gap-2">
            {stage.decisions.map((d, i) => (
              <li key={i} className="break-words">
                <span className="font-medium">{STAGE_DECISION_LABELS[d.decision]}</span> <span className="text-muted-foreground">({shortDate(d.decidedOn)})</span>
                <p>{d.reason}</p>
              </li>
            ))}
          </ul>
        )}
        {stage.needsDecision && <p className="font-medium text-destructive">Terminó el {shortDate(stage.endsOn!)} y falta decidir qué sigue. Mientras tanto, todo se sigue contando en esta etapa.</p>}
        {!isStageClosed(stage) && (
          <p className="text-muted-foreground">{stage.decision ? `Lo acordado: ${stage.decision}` : "Todavía no escribiste qué pasa si no se cumplen las metas."}</p>
        )}
        {isCurrent && started && !isStageClosed(stage) && (
          <DecisionForm key={`${index} ${stage.decisions.length}`} index={index} name={stage.name} nextName={nextName} endsOn={stage.endsOn} today={today} urgent={stage.needsDecision} />
        )}
        {isCurrent && !started && !stage.startsOn && (
          <Link href="/stages/plan" className="w-fit underline underline-offset-4">
            Poner la fecha de inicio
          </Link>
        )}
      </CardContent>
    </Card>
  );
}
