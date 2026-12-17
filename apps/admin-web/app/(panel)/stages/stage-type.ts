import type { LaunchProgress } from "@pedilo/api-client";

export type Plan = NonNullable<LaunchProgress["plan"]>;
export type Stage = Plan["stages"][number];
export type Goal = Stage["goals"][number];

const STAGE_STATE = { PLANNED: "Sin empezar", RUNNING: "En curso", DONE: "Terminada" } as const;

export const measures = (stage: Stage, metric: Goal["metric"]) => stage.goals.some((g) => g.metric === metric);

/** Cómo está la etapa, dicho igual en la línea y en el título. */
export function stageState(stage: Stage): string {
  if (stage.decisions.at(-1)?.decision === "STOP") return "Frenada";
  return stage.needsDecision ? "Falta decidir" : STAGE_STATE[stage.state];
}
