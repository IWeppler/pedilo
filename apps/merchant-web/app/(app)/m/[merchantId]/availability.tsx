"use client";

import { Popover } from "@base-ui/react/popover";
import { withConnection } from "@pedilo/web-utils";
import { LoaderCircle } from "lucide-react";
import { useState, useSyncExternalStore, useTransition } from "react";

import { cn } from "@/lib/utils";

import { type AvailabilityChoice, setAvailability } from "./actions";

type Availability = { pausedAt: string | null; delay: { minutes: number; until: string } | null };

const DELAYS = [15, 30, 45] as const;

const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

// La demora termina sola: el botón vuelve a «Abierto» sin recargar.
const TICK_MS = 15_000;
function subscribeTick(onChange: () => void) {
  const id = window.setInterval(onChange, TICK_MS);
  return () => window.clearInterval(id);
}
const tickSnapshot = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;

/**
 * Abierto · con demora · pausado, a la derecha del navbar (ADR 0056). Para cuando hay mucho
 * alboroto: la demora suma minutos al tiempo que ve el cliente durante una hora; la pausa deja
 * de tomar pedidos hasta que la saquen.
 */
export function AvailabilityControl({ merchantId, availability }: { merchantId: string; availability: Availability }) {
  const now = useSyncExternalStore(subscribeTick, tickSnapshot, () => null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const paused = availability.pausedAt !== null;
  const delay = availability.delay && (now === null || new Date(availability.delay.until).getTime() > now) ? availability.delay : null;
  const state = paused ? "paused" : delay ? "delayed" : "open";

  const choose = (choice: AvailabilityChoice) =>
    start(async () => {
      setError(null);
      const { message } = await withConnection(async () => ({ message: await setAvailability(merchantId, choice) }));
      if (message) setError(message);
      else setOpen(false);
    });

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-full border px-3 pointer-coarse:h-10 text-sm font-medium transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          state === "open" && "border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
          state === "delayed" && "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100",
          state === "paused" && "border-red-200 bg-red-50 text-red-900 hover:bg-red-100 dark:border-red-900 dark:bg-red-950 dark:text-red-100",
        )}
      >
        <span
          className={cn(
            "size-2 rounded-full",
            state === "open" && "bg-emerald-500",
            state === "delayed" && "bg-amber-500",
            state === "paused" && "bg-red-500",
          )}
          aria-hidden
        />
        {state === "open" && "Abierto"}
        {state === "delayed" && (
          <>
            Demora +{delay!.minutes}′<span className="hidden sm:inline"> · hasta {timeOf(delay!.until)}</span>
          </>
        )}
        {state === "paused" && "Pausado"}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} className="z-50">
          <Popover.Popup className="grid w-80 gap-1 rounded-xl border bg-background p-1 text-sm outline-none" aria-busy={pending}>
            <Popover.Title className="px-3 pt-2 pb-1 font-semibold">¿Cómo estás tomando pedidos?</Popover.Title>

            <Option
              active={state === "open"}
              disabled={pending}
              onClick={() => choose({ mode: "OPEN" })}
              dot="bg-emerald-500"
              title="Abierto"
              hint="Recibís pedidos con el tiempo de siempre."
            />

            <div className={cn("grid gap-2 rounded-lg px-3 py-2", state === "delayed" && "bg-muted")}>
              <span className="flex items-center gap-2 font-medium">
                <span className="size-2 rounded-full bg-amber-500" aria-hidden />
                Con demora
              </span>
              <span className="text-xs text-muted-foreground">
                Seguís recibiendo pedidos; el cliente ve «Con demora» y el tiempo estimado sube. Dura una hora y se termina sola.
              </span>
              <div className="flex gap-1.5">
                {DELAYS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={pending}
                    aria-pressed={delay?.minutes === m}
                    onClick={() => choose({ mode: "DELAYED", delayMinutes: m })}
                    className={cn(
                      "flex-1 rounded-md border px-2 py-1.5 text-sm font-medium transition-colors hover:bg-background disabled:opacity-50",
                      delay?.minutes === m && "border-amber-400 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
                    )}
                  >
                    +{m} min
                  </button>
                ))}
              </div>
              {delay && <span className="text-xs text-muted-foreground">Termina a las {timeOf(delay.until)}. Elegirla de nuevo la renueva.</span>}
            </div>

            <Option
              active={state === "paused"}
              disabled={pending}
              onClick={() => choose({ mode: "PAUSED" })}
              dot="bg-red-500"
              title="Pausar pedidos"
              hint={
                paused
                  ? `Pausado desde las ${timeOf(availability.pausedAt!)}. No se termina solo: volvé a «Abierto» cuando puedas.`
                  : "No recibís pedidos nuevos hasta que lo vuelvas a abrir. En la app aparecés con los cerrados."
              }
            />

            {(pending || error) && (
              <p className={cn("flex items-center gap-2 px-3 pb-2 text-xs", error ? "text-destructive" : "text-muted-foreground")}>
                {pending && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
                {error ?? "Guardando…"}
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Option({
  active,
  disabled,
  onClick,
  dot,
  title,
  hint,
}: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  dot: string;
  title: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "grid gap-1 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted disabled:opacity-50",
        active && "bg-muted",
      )}
    >
      <span className="flex items-center gap-2 font-medium">
        <span className={cn("size-2 rounded-full", dot)} aria-hidden />
        {title}
        {active && <span className="ml-auto text-xs font-normal text-muted-foreground">Ahora</span>}
      </span>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </button>
  );
}
