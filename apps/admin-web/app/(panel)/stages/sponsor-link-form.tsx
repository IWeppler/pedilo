"use client";

import { formKey } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";

import { CopyButton } from "./copy-button";
import { createLink, type SponsorLinkState } from "./share-actions";

export function SponsorLinkForm() {
  const [state, formAction] = useActionState<SponsorLinkState, FormData>(createLink, {});
  const v = state.values;
  const err = state.fieldErrors ?? {};
  return (
    <div className="grid gap-5">
      <form key={formKey(v)} action={formAction} className="grid gap-4">
        <FormField id="label" label="Para quién es" error={err.label}>
          <Input {...fieldA11y("label", err.label)} defaultValue={v?.label ?? ""} placeholder="Municipalidad de Tostado" maxLength={80} />
        </FormField>
        <FormField id="expiresInDays" label="Vence en">
          <NativeSelect id="expiresInDays" name="expiresInDays" defaultValue={v?.expiresInDays ?? "90"}>
            <option value="30">30 días</option>
            <option value="90">90 días</option>
            <option value="365">Un año</option>
          </NativeSelect>
        </FormField>
        <FormField id="includesPlan" label="Qué puede ver">
          <NativeSelect id="includesPlan" name="includesPlan" defaultValue={v?.includesPlan ?? ""}>
            <option value="">Patrocinador: encuestas, sin plata ni metas</option>
            <option value="on">Inversor: también el plan, los gastos y las metas</option>
          </NativeSelect>
        </FormField>
        <FormField
          id="ordersSince"
          label="Mostrar pedidos reales desde (opcional)"
          hint="Poné el día que abriste, para no contar los pedidos de prueba."
          error={err.ordersSince}
        >
          <Input {...fieldA11y("ordersSince", err.ordersSince, true)} type="date" defaultValue={v?.ordersSince ?? ""} />
        </FormField>
        <div>
          <SubmitButton>Crear link</SubmitButton>
        </div>
      </form>
      {state.message && (
        <p className="text-destructive" role="alert">
          {state.message}
        </p>
      )}
      {state.link && (
        <div className="grid gap-2 rounded-lg border p-4" role="status">
          <p className="font-medium">Copialo ahora: por seguridad, no se vuelve a mostrar.</p>
          <p className="min-w-0 break-all">{state.link}</p>
          <div className="flex flex-wrap items-center gap-3">
            <CopyButton text={state.link} />
          </div>
        </div>
      )}
    </div>
  );
}
