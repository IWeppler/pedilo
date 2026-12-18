"use client";

import type { Campaign } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { formKey, type FormState, initialFormState } from "@pedilo/web-utils";
import { X } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isoToLocalInput } from "@/lib/datetime";

import { type PickedProduct, searchCampaignProducts } from "./actions";
import type { CampaignOptions } from "./options";

const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** Lo que trae una plantilla (o la campaña que se edita) para llenar el formulario. */
export type CampaignDraft = Pick<Campaign, "cityId" | "name" | "title" | "subtitle" | "startsAt" | "endsAt" | "dailyFromMinute" | "dailyToMinute" | "weekdays" | "priority" | "sponsorName" | "merchantIds" | "foodTypeIds">;

const hhmm = (minute: number | null) => (minute == null ? "" : `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);

/**
 * Campaña del inicio (ADR 0104). Lo que va a ver el cliente arriba, cuándo y con qué productos:
 * los elegidos a mano van primero y después se suman los de los tipos de comida.
 */
export function CampaignForm({
  action,
  draft,
  products,
  options,
  editing,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  draft: CampaignDraft;
  products: PickedProduct[];
  options: CampaignOptions;
  editing: boolean;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  const value = (key: string, fallback: string) => v?.[key] ?? fallback;
  const [allDay, setAllDay] = useState(draft.dailyFromMinute == null);
  const [cityId, setCityId] = useState(draft.cityId);
  const [title, setTitle] = useState(draft.title);
  const [subtitle, setSubtitle] = useState(draft.subtitle ?? "");
  const weekdays = new Set(draft.weekdays);
  const merchants = new Set(draft.merchantIds);
  const foodTypes = new Set(draft.foodTypeIds);

  return (
    <form key={formKey(v)} action={formAction} className="grid gap-6 lg:grid-cols-[minmax(0,36rem)_1fr]">
      <div className="grid content-start gap-5">
        {state.message && (
          <Alert variant="destructive">
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        )}

        {options.cities.length > 1 ? (
          <FormField id="cityId" label="Ciudad" error={err.cityId}>
            <select id="cityId" name="cityId" value={cityId} onChange={(e) => setCityId(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
              {options.cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>
        ) : (
          <input type="hidden" name="cityId" value={cityId} />
        )}

        <FormField id="name" label="Nombre interno" error={err.name} hint="Para encontrarla en esta lista: «Superclásico marzo», «San Valentín 2027».">
          <Input {...fieldA11y("name", err.name)} defaultValue={value("name", draft.name)} required minLength={2} maxLength={80} />
        </FormField>

        <FormField id="title" label="Título que ve el cliente" error={err.title} hint="Corto y en el idioma del pueblo: «Hoy juega el pueblo».">
          <Input {...fieldA11y("title", err.title)} value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={60} />
        </FormField>

        <FormField id="subtitle" label="Bajada (opcional)" error={err.subtitle} hint="Qué hay para pedir: «Pizzas, empanadas y bebidas».">
          <Input {...fieldA11y("subtitle", err.subtitle, true)} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={120} />
        </FormField>

        <div className="flex flex-wrap gap-4">
          <FormField id="startsAt" label="Desde" error={err.startsAt}>
            <Input {...fieldA11y("startsAt", err.startsAt)} type="datetime-local" required defaultValue={value("startsAt", isoToLocalInput(draft.startsAt))} />
          </FormField>
          <FormField id="endsAt" label="Hasta" error={err.endsAt} hint="Pasada esta fecha se oculta sola.">
            <Input {...fieldA11y("endsAt", err.endsAt)} type="datetime-local" required defaultValue={value("endsAt", isoToLocalInput(draft.endsAt))} />
          </FormField>
        </div>

        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm font-medium">Cuándo se ve</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="allDay" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="size-4 accent-primary" />
            Todo el día
          </label>
          {!allDay && (
            <div className="flex flex-wrap gap-4">
              <FormField id="dailyFrom" label="De" error={err.dailyFrom}>
                <Input {...fieldA11y("dailyFrom", err.dailyFrom)} type="time" defaultValue={value("dailyFrom", hhmm(draft.dailyFromMinute))} className="w-32" />
              </FormField>
              <FormField id="dailyTo" label="A" error={err.dailyTo} hint="Si es antes que «De», sigue después de medianoche.">
                <Input {...fieldA11y("dailyTo", err.dailyTo)} type="time" defaultValue={value("dailyTo", hhmm(draft.dailyToMinute))} className="w-32" />
              </FormField>
            </div>
          )}
          <div className="flex flex-wrap gap-3 text-sm" role="group" aria-label="Días">
            {WEEKDAYS.map((label, day) => (
              <label key={label} className="flex items-center gap-1.5">
                <input type="checkbox" name="weekdays" value={day} defaultChecked={weekdays.has(day)} className="size-4 accent-primary" />
                {label}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Sin marcar ningún día, todos.</p>
        </fieldset>

        <Checks name="foodTypeIds" label="Tipos de comida" hint="Suma los productos con foto de estos tipos. Sin comercios elegidos, de todos los de comida abiertos." items={options.foodTypes} selected={foodTypes} />
        <Checks name="merchantIds" label="Comercios que participan" hint="Se muestran debajo de la campaña, y los tipos de comida se buscan solo en ellos." items={options.merchants} selected={merchants} />
        <ProductPicker cityId={cityId} initial={products} />

        <div className="flex flex-wrap gap-4">
          <FormField id="priority" label="Prioridad" error={err.priority} hint="Con dos a la vez, gana la más alta.">
            <Input {...fieldA11y("priority", err.priority)} type="number" min={0} max={100} defaultValue={value("priority", String(draft.priority))} className="w-24" />
          </FormField>
          <FormField id="sponsorName" label="Acompaña (opcional)" error={err.sponsorName} hint="Una marca que la patrocina; se ve como «Con …».">
            <Input {...fieldA11y("sponsorName", err.sponsorName, true)} defaultValue={value("sponsorName", draft.sponsorName ?? "")} maxLength={60} className="w-64" />
          </FormField>
        </div>

        <div className="flex gap-2">
          <SubmitButton>{editing ? "Guardar" : "Crear campaña"}</SubmitButton>
          <Link href="/campaigns" className={buttonVariants({ variant: "ghost" })}>
            Cancelar
          </Link>
        </div>
      </div>

      {/* Cómo se ve el encabezado en la app, mientras se escribe. */}
      <aside className="grid content-start gap-2 lg:sticky lg:top-6" aria-label="Vista previa">
        <p className="text-sm font-medium">Así arranca en el inicio</p>
        <div className="w-80 rounded-2xl border bg-background p-4 shadow-sm">
          <p className="text-lg leading-tight font-bold tracking-tight">{title || "Título de la campaña"}</p>
          {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-3 grid grid-cols-2 gap-2" aria-hidden>
            <div className="aspect-[5/4] rounded-xl bg-muted" />
            <div className="aspect-[5/4] rounded-xl bg-muted" />
          </div>
        </div>
        <p className="max-w-80 text-xs text-muted-foreground">Con imagen, va arriba del título en 2:1. Se sube después de crearla.</p>
      </aside>
    </form>
  );
}

function Checks({ name, label, hint, items, selected }: { name: string; label: string; hint: string; items: Array<{ id: string; name: string }>; selected: Set<string> }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="grid max-h-44 grid-cols-2 gap-1 overflow-y-auto rounded-lg border p-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay.</p>
        ) : (
          items.map((i) => (
            <label key={i.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={name} value={i.id} defaultChecked={selected.has(i.id)} className="size-4 accent-primary" />
              <span className="truncate">{i.name}</span>
            </label>
          ))
        )}
      </div>
    </fieldset>
  );
}

/** Productos elegidos a mano: van primeros, en este orden. */
function ProductPicker({ cityId, initial }: { cityId: string; initial: PickedProduct[] }) {
  const [picked, setPicked] = useState(initial);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedProduct[]>([]);
  const [pending, startTransition] = useTransition();
  const latest = useRef(0);

  useEffect(() => {
    const ticket = ++latest.current;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const found = await searchCampaignProducts(cityId, q);
        if (ticket === latest.current) setResults(found);
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [cityId, q]);

  const chosen = new Set(picked.map((p) => p.productId));
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">Productos elegidos a mano (opcional)</legend>
      <p className="text-xs text-muted-foreground">Van primeros. Solo se muestran mientras su comercio está abierto.</p>
      {picked.map((p) => (
        <input key={p.productId} type="hidden" name="productIds" value={p.productId} />
      ))}
      {picked.length > 0 && (
        <ul className="grid gap-1">
          {picked.map((p) => (
            <li key={p.productId} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {p.name} <span className="text-muted-foreground">· {p.merchantName}</span>
              </span>
              <button
                type="button"
                onClick={() => setPicked((list) => list.filter((x) => x.productId !== p.productId))}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={`Sacar ${p.name}`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar un producto por nombre…" aria-label="Buscar un producto" />
      {q.trim().length >= 2 && (
        <ul className="grid max-h-52 gap-0.5 overflow-y-auto rounded-lg border p-1" aria-busy={pending}>
          {results.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">{pending ? "Buscando…" : "No hay productos con ese nombre."}</li>}
          {results.map((p) => (
            <li key={p.productId}>
              <button
                type="button"
                disabled={chosen.has(p.productId)}
                onClick={() => setPicked((list) => [...list, p])}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
              >
                <span className="min-w-0 flex-1 truncate">
                  {p.name} <span className="text-muted-foreground">· {p.merchantName}</span>
                </span>
                <span className="text-muted-foreground tabular-nums">{formatARS(p.priceMinor)}</span>
                {!p.imageUrl && <span className="text-xs text-muted-foreground">sin foto</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
