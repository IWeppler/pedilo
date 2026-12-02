"use client";

import { initialFormState } from "@pedilo/web-utils";
import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { rateCourier } from "./actions";

/**
 * Calificar al repartidor de Pedilo que hizo el reparto (ADR 0044): estrellas y un comentario
 * opcional que lee solo Pedilo. Una vez, hasta 14 días después.
 */
export function CourierRating({
  merchantId,
  deliveryId,
  courierName,
  stars: given,
}: {
  merchantId: string;
  deliveryId: string;
  courierName: string;
  /** Las que ya dio; null = todavía puede calificar. */
  stars: number | null;
}) {
  const [state, formAction, pending] = useActionState(rateCourier.bind(null, merchantId, deliveryId), initialFormState);
  const [stars, setStars] = useState(0);

  if (given !== null) {
    return (
      <p className="text-xs text-muted-foreground">
        Calificaste a {courierName}:{" "}
        <span aria-label={`${given} de 5 estrellas`} className="tracking-wider text-foreground">
          {"★".repeat(given)}
          <span className="text-muted-foreground/40">{"★".repeat(5 - given)}</span>
        </span>
      </p>
    );
  }

  return (
    <form action={formAction} className="grid gap-2 rounded-lg border p-3">
      <p className="text-sm font-medium">¿Cómo trabajó {courierName}?</p>
      <div className="flex items-center gap-1" role="radiogroup" aria-label="Calificación de 1 a 5 estrellas">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} ${n === 1 ? "estrella" : "estrellas"}`}
            onClick={() => setStars(n)}
            className={cn("text-2xl leading-none", n <= stars ? "text-amber-500" : "text-muted-foreground/40")}
          >
            ★
          </button>
        ))}
      </div>
      <input type="hidden" name="stars" value={stars} />
      {stars > 0 && (
        <div className="flex flex-wrap gap-2">
          <Input
            name="comment"
            maxLength={500}
            placeholder="Comentario para Pedilo (opcional)"
            aria-label="Comentario sobre el repartidor"
            className="min-w-48 flex-1"
          />
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "…" : "Calificar"}
          </Button>
        </div>
      )}
      {state.message && <p className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}
