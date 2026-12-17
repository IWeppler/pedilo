import { Check, CircleAlert, Pause } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

import { type Stage, stageState } from "./stage-type";

/** La línea de etapas. En el celular solo se lee el nombre de la elegida. */
export function Stepper({ stages, current, selected }: { stages: Stage[]; current: number; selected: number }) {
  return (
    <nav aria-label="Etapas">
      <ol className="flex">
        {stages.map((stage, i) => {
          const last = stage.decisions.at(-1)?.decision;
          const passed = last === "ADVANCE";
          const isSelected = i === selected;
          const note = last !== "STOP" && i === current && stage.state === "PLANNED" ? "Ahora, sin fecha" : stageState(stage);
          return (
            <li key={i} className="relative min-w-0 flex-1">
              {i > 0 && (
                <span aria-hidden className={cn("absolute top-[1.375rem] right-1/2 left-[-50%] h-0.5", i <= current ? "bg-foreground" : "bg-border")} />
              )}
              <Link
                href={`/stages?stage=${i + 1}`}
                aria-current={isSelected ? "step" : undefined}
                className={cn(
                  "relative z-10 grid justify-items-center gap-1.5 rounded-xl px-1 py-2 text-center text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50",
                  !isSelected && "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-7 items-center justify-center rounded-full border-2 bg-background text-xs font-semibold tabular-nums",
                    passed || i === current ? "border-foreground text-foreground" : "border-border",
                    passed && "bg-foreground text-background",
                    isSelected && "ring-3 ring-foreground/15",
                  )}
                >
                  {passed ? (
                    <Check className="size-4" aria-hidden />
                  ) : last === "STOP" ? (
                    <Pause className="size-3.5" aria-hidden />
                  ) : stage.needsDecision ? (
                    <CircleAlert className="size-4 text-destructive" aria-hidden />
                  ) : (
                    i + 1
                  )}
                </span>
                <span className={cn("max-w-full truncate", isSelected ? "font-medium max-sm:overflow-visible max-sm:whitespace-nowrap" : "max-sm:sr-only")}>{stage.name}</span>
                <span className="text-xs text-muted-foreground max-sm:sr-only">{note}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
