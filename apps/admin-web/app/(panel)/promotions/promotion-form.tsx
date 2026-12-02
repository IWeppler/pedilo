"use client";

import type { PlatformPromotion } from "@pedilo/api-client";
import { formKey, type FormState, initialFormState, minorToPesosInput } from "@pedilo/web-utils";
import Link from "next/link";
import { useActionState, useState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isoToLocalInput } from "@/lib/datetime";

type Kind = PlatformPromotion["kind"];
type Benefit = PlatformPromotion["benefit"];

const KINDS: Array<[Kind, string, string]> = [
  ["AUTO", "Automática", "Se aplica sola en las ciudades o comercios elegidos, entre las fechas."],
  ["WELCOME", "Bienvenida", "Solo en el primer pedido de cada cliente."],
  ["COUPON", "Cupón de campaña", "El cliente escribe el código en el checkout."],
];

/**
 * Promo de Pedilo (ADR 0047). La paga Pedilo: se suma a la del comercio y al comercio se le
 * acredita el descuento en la liquidación semanal.
 */
export function PlatformPromotionForm({
  action,
  promotion,
  cities,
  merchants,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  promotion?: PlatformPromotion;
  cities: Array<{ id: string; name: string }>;
  merchants: Array<{ id: string; name: string }>;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  const value = (key: string, fallback: string) => v?.[key] ?? fallback;
  const [kind, setKind] = useState<Kind>((v?.kind as Kind) ?? promotion?.kind ?? "AUTO");
  const [benefit, setBenefit] = useState<Benefit>((v?.benefit as Benefit) ?? promotion?.benefit ?? "PERCENT");
  const active = v ? v.active === "on" : (promotion?.active ?? true);
  const selectedCities = new Set(promotion?.cityIds ?? []);
  const selectedMerchants = new Set(promotion?.merchantIds ?? []);

  return (
    <form key={formKey(v)} action={formAction} className="grid max-w-xl gap-5">
      {state.message && (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Tipo</legend>
        {KINDS.map(([id, label, hint]) => (
          <label key={id} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="kind"
              value={id}
              checked={kind === id}
              disabled={!!promotion && promotion.kind !== id}
              onChange={() => setKind(id)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span>
              {label} <span className="text-muted-foreground">— {hint}</span>
            </span>
          </label>
        ))}
        {promotion && <input type="hidden" name="kind" value={promotion.kind} />}
      </fieldset>

      <FormField id="title" label="Nombre que ve el cliente" error={err.title} hint="Por ejemplo: «Bienvenida Pedilo» o «Finde en Tostado».">
        <Input {...fieldA11y("title", err.title)} defaultValue={value("title", promotion?.title ?? "")} required minLength={3} maxLength={60} />
      </FormField>

      {kind === "COUPON" && (
        <FormField id="code" label="Código" error={err.code} hint="3 a 20 letras o números. Le gana a un cupón del comercio con el mismo código.">
          <Input
            {...fieldA11y("code", err.code)}
            defaultValue={value("code", promotion?.code ?? "")}
            required
            minLength={3}
            maxLength={20}
            className="w-56 uppercase"
          />
        </FormField>
      )}

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-medium">Beneficio</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["PERCENT", "Porcentaje"],
              ["FIXED", "Monto fijo"],
              ["FREE_DELIVERY", "Envío gratis"],
            ] as const
          ).map(([id, label]) => (
            <label key={id} className="flex items-center gap-2">
              <input type="radio" name="benefit" value={id} checked={benefit === id} onChange={() => setBenefit(id)} className="size-4 accent-primary" />
              {label}
            </label>
          ))}
        </div>
        {benefit === "PERCENT" && (
          <div className="flex flex-wrap gap-4">
            <FormField id="percent" label="Porcentaje" error={err.percent}>
              <Input
                {...fieldA11y("percent", err.percent)}
                type="number"
                min={1}
                max={90}
                defaultValue={value("percent", promotion?.benefit === "PERCENT" ? String(promotion.value) : "")}
                className="w-24"
              />
            </FormField>
            <FormField id="maxDiscount" label="Tope (opcional)" error={err.maxDiscount}>
              <Input
                {...fieldA11y("maxDiscount", err.maxDiscount, true)}
                inputMode="decimal"
                placeholder="$"
                defaultValue={value("maxDiscount", promotion?.maxDiscountMinor ? minorToPesosInput(promotion.maxDiscountMinor) : "")}
                className="w-36"
              />
            </FormField>
          </div>
        )}
        {benefit === "FIXED" && (
          <FormField id="amount" label="Monto ($)" error={err.amount}>
            <Input
              {...fieldA11y("amount", err.amount)}
              inputMode="decimal"
              defaultValue={value("amount", promotion?.benefit === "FIXED" ? minorToPesosInput(promotion.value) : "")}
              className="w-36"
            />
          </FormField>
        )}
        <p className="text-xs text-muted-foreground">
          Se aplica después de la promo del comercio, sobre lo que queda de los productos. El envío gratis solo vale en pedidos con envío.
        </p>
      </fieldset>

      <FormField id="minSubtotal" label="Pedido mínimo (opcional)" error={err.minSubtotal}>
        <Input
          {...fieldA11y("minSubtotal", err.minSubtotal, true)}
          inputMode="decimal"
          placeholder="$"
          defaultValue={value("minSubtotal", promotion?.minSubtotalMinor ? minorToPesosInput(promotion.minSubtotalMinor) : "")}
          className="w-36"
        />
      </FormField>

      <Picker name="cityIds" label="Ciudades" hint="Sin marcar ninguna = todas." items={cities} selected={selectedCities} />
      <Picker name="merchantIds" label="Comercios" hint="Sin marcar ninguno = todos." items={merchants} selected={selectedMerchants} />

      <div className="flex flex-wrap gap-4">
        <FormField id="startsAt" label="Desde" error={err.startsAt} hint="Vacío = ahora.">
          <Input {...fieldA11y("startsAt", err.startsAt, true)} type="datetime-local" defaultValue={value("startsAt", isoToLocalInput(promotion?.startsAt))} />
        </FormField>
        <FormField id="endsAt" label="Hasta" error={err.endsAt} hint="Vacío = sin fin.">
          <Input {...fieldA11y("endsAt", err.endsAt, true)} type="datetime-local" defaultValue={value("endsAt", isoToLocalInput(promotion?.endsAt))} />
        </FormField>
      </div>

      <div className="flex flex-wrap gap-4">
        <FormField id="maxRedemptions" label="Cupo total (opcional)" error={err.maxRedemptions}>
          <Input
            {...fieldA11y("maxRedemptions", err.maxRedemptions, true)}
            type="number"
            min={1}
            defaultValue={value("maxRedemptions", promotion?.maxRedemptions ? String(promotion.maxRedemptions) : "")}
            className="w-32"
          />
        </FormField>
        {kind === "AUTO" && (
          <FormField id="perCustomerLimit" label="Usos por cliente (opcional)" error={err.perCustomerLimit}>
            <Input
              {...fieldA11y("perCustomerLimit", err.perCustomerLimit, true)}
              type="number"
              min={1}
              defaultValue={value("perCustomerLimit", promotion?.perCustomerLimit ? String(promotion.perCustomerLimit) : "")}
              className="w-32"
            />
          </FormField>
        )}
      </div>
      {kind !== "AUTO" && <p className="-mt-3 text-xs text-muted-foreground">Una vez por cliente.</p>}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={active} className="size-4 accent-primary" />
        Activa
      </label>

      <div className="flex gap-2">
        <SubmitButton>{promotion ? "Guardar" : "Crear promo"}</SubmitButton>
        <Link href="/promotions" className={buttonVariants({ variant: "ghost" })}>
          Cancelar
        </Link>
      </div>
    </form>
  );
}

function Picker({
  name,
  label,
  hint,
  items,
  selected,
}: {
  name: string;
  label: string;
  hint: string;
  items: Array<{ id: string; name: string }>;
  selected: Set<string>;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="grid max-h-48 gap-1 overflow-y-auto rounded-lg border p-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay.</p>
        ) : (
          items.map((i) => (
            <label key={i.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name={name} value={i.id} defaultChecked={selected.has(i.id)} className="size-4 accent-primary" />
              {i.name}
            </label>
          ))
        )}
      </div>
    </fieldset>
  );
}
