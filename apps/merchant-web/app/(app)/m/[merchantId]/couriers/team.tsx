"use client";

import { formKey, initialFormState } from "@pedilo/web-utils";
import { useActionState, useState, useTransition } from "react";

import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { addTeamCourier, removeTeamCourier } from "./actions";

export type TeamCourier = { id: string; name: string; phone: string; available: boolean };

/**
 * Tus repartidores (ADR 0052): cuando pedís repartidor, la oferta les llega primero a ellos y
 * durante 90 segundos nadie más la ve. Si nadie del equipo la toma, sigue para todos.
 */
export function Team({ merchantId, couriers }: { merchantId: string; couriers: TeamCourier[] }) {
  const [state, action] = useActionState(addTeamCourier.bind(null, merchantId), initialFormState);
  const v = state.values;

  return (
    <div className="grid gap-3">
      {couriers.length > 0 && (
        <ul className="grid gap-1">
          {couriers.map((c) => (
            <TeamRow key={c.id} merchantId={merchantId} courier={c} />
          ))}
        </ul>
      )}
      <form key={formKey(v)} action={action} className="grid gap-1.5 text-sm">
        <label htmlFor="team-phone" className="font-medium">
          Sumar por teléfono
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="team-phone"
            name="phone"
            inputMode="tel"
            autoComplete="off"
            required
            placeholder="3491 555000"
            className="h-8 w-44"
            defaultValue={v?.phone ?? ""}
            aria-describedby="team-phone-hint"
          />
          <SubmitButton pendingText="Sumando…">Sumar</SubmitButton>
        </div>
        <p id="team-phone-hint" className="text-xs text-muted-foreground">
          Tiene que tener la app de repartidores de Pedilo, aprobada.
        </p>
        {state.message && <p className="text-xs text-destructive">{state.message}</p>}
      </form>
    </div>
  );
}

function TeamRow({ merchantId, courier: c }: { merchantId: string; courier: TeamCourier }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
      <span className={c.available ? "size-2 rounded-full bg-emerald-500" : "size-2 rounded-full bg-muted-foreground/40"} aria-hidden />
      <span className="font-medium">{c.name}</span>
      <span className="text-muted-foreground">{c.available ? "Disponible" : "No disponible"}</span>
      <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="text-muted-foreground underline underline-offset-2">
        {c.phone}
      </a>
      <Button
        type="button"
        variant={confirm ? "destructive" : "ghost"}
        size="sm"
        className="ml-auto"
        disabled={pending}
        onClick={() =>
          confirm
            ? start(async () => {
                setError(await removeTeamCourier(merchantId, c.id));
                setConfirm(false);
              })
            : setConfirm(true)
        }
        onBlur={() => setConfirm(false)}
      >
        {pending ? "Sacando…" : confirm ? "¿Sacarlo?" : "Sacar"}
      </Button>
      {error && <p className="w-full text-xs text-destructive">{error}</p>}
    </li>
  );
}
