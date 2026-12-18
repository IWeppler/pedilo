"use client";

import { DELIVERY_COURIERS, DELIVERY_COURIERS_LABELS, type DeliveryCouriers } from "@pedilo/domain";
import { type FormState, initialFormState } from "@pedilo/web-utils";
import Link from "next/link";
import { useActionState, useState } from "react";

import { SubmitButton } from "@/components/submit-button";
import { cn } from "@/lib/utils";

/**
 * Quién reparte los pedidos con envío (ADR 0101): al marcar listo un envío se pide repartidor solo,
 * a los del comercio, a los de Voyya o primero a unos y después a los otros.
 */
export function DeliveryCouriersForm({
  action,
  value,
  team,
  couriersHref,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  value: DeliveryCouriers | null;
  /** Repartidores propios cargados. */
  team: number;
  couriersHref: string;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const [choice, setChoice] = useState<DeliveryCouriers | null>(value);
  const error = state.fieldErrors?.couriers ?? state.message;
  const needsTeam = (choice === "OWN" || choice === "BOTH") && team === 0;

  return (
    <form action={formAction} className="grid gap-3">
      <fieldset className="grid gap-2 sm:grid-cols-3" aria-describedby={error ? "couriers-error" : undefined}>
        <legend className="sr-only">Quién reparte tus pedidos</legend>
        {DELIVERY_COURIERS.map((key) => {
          const { title, hint } = DELIVERY_COURIERS_LABELS[key];
          const on = choice === key;
          return (
            <label
              key={key}
              className={cn(
                "relative grid cursor-pointer content-start gap-1 rounded-lg border p-3 text-sm transition-[border-color,box-shadow] duration-150 has-focus-visible:ring-2 has-focus-visible:ring-ring",
                on ? "border-foreground shadow-[inset_0_0_0_1px_var(--color-foreground)]" : "hover:border-foreground/40",
              )}
            >
              <input
                type="radio"
                name="couriers"
                value={key}
                checked={on}
                onChange={() => setChoice(key)}
                className="sr-only"
              />
              <span className="font-medium">{title}</span>
              <span className="text-pretty text-muted-foreground">{hint}</span>
            </label>
          );
        })}
      </fieldset>

      {needsTeam && (
        <p className="text-sm text-muted-foreground">
          {choice === "OWN" ? "Sin repartidores tuyos en la app, los envíos los mandás por tu cuenta." : "Todavía no sumaste repartidores tuyos."}{" "}
          <Link href={couriersHref} className="font-medium text-foreground underline underline-offset-4">
            Sumalos en Repartidores
          </Link>{" "}
          con su teléfono: así las ofertas les llegan primero a ellos.
        </p>
      )}
      {error && (
        <p id="couriers-error" className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <SubmitButton size="sm">Guardar</SubmitButton>
        {state.saved && !error && choice === value && (
          <span className="text-sm text-muted-foreground" role="status">
            Guardado
          </span>
        )}
      </div>
    </form>
  );
}
