"use client";

import { formKey } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Input } from "@/components/ui/input";

import { CopyButton } from "../copy-button";
import { createLink, type SponsorLinkState } from "./actions";

export function SponsorLinkForm() {
  const [state, formAction] = useActionState<SponsorLinkState, FormData>(createLink, {});
  const v = state.values;
  const err = state.fieldErrors ?? {};
  return (
    <div className="grid gap-5">
      <form key={formKey(v)} action={formAction} className="flex flex-wrap items-end gap-4">
        <FormField id="label" label="Para quién es" error={err.label}>
          <Input {...fieldA11y("label", err.label)} defaultValue={v?.label ?? ""} placeholder="Municipalidad de Tostado" maxLength={80} className="w-64" />
        </FormField>
        <FormField id="expiresInDays" label="Vence en">
          <NativeSelect id="expiresInDays" name="expiresInDays" defaultValue={v?.expiresInDays ?? "90"}>
            <option value="30">30 días</option>
            <option value="90">90 días</option>
            <option value="365">Un año</option>
          </NativeSelect>
        </FormField>
        <FormField id="ordersSince" label="Mostrar pedidos reales desde (opcional)" error={err.ordersSince}>
          <Input {...fieldA11y("ordersSince", err.ordersSince)} type="date" defaultValue={v?.ordersSince ?? ""} className="w-44" />
        </FormField>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" name="includesPlan" className="size-4" defaultChecked={v?.includesPlan === "on"} />
          Incluir el plan de inversión
        </label>
        <SubmitButton>Crear link</SubmitButton>
      </form>
      <p className="text-sm text-muted-foreground">Poné la fecha de apertura para no contar los pedidos de prueba. Sin fecha, el informe no muestra pedidos.</p>
      {state.message && (
        <p className="text-sm text-destructive" role="alert">
          {state.message}
        </p>
      )}
      {state.link && (
        <div className="grid gap-2 rounded-lg border p-4" role="status">
          <p className="text-sm font-medium">Copialo ahora: por seguridad, no se vuelve a mostrar.</p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="min-w-0 break-all text-sm">{state.link}</span>
            <CopyButton text={state.link} />
          </div>
        </div>
      )}
    </div>
  );
}
