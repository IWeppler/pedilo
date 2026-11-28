"use client";

import { formatDateTime, formKey, initialFormState } from "@pedilo/web-utils";
import { useActionState } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import { cancelMerchantOrder, strikeMerchant } from "../actions";

const TEXTAREA =
  "w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

const NEXT_STEP = ["La primera es un aviso en el panel del comercio.", "La segunda lo baja en la lista de la app.", "La tercera pausa el local."];

/** Advertencias por cancelaciones (ADR 0038): las vigentes y el form para sumar una. */
export function StrikesCard({
  merchantId,
  strikes,
  approved,
}: {
  merchantId: string;
  strikes: Array<{ level: number; reason: string; createdAt: string }>;
  approved: boolean;
}) {
  const [state, action] = useActionState(strikeMerchant.bind(null, merchantId), initialFormState);
  const reasonError = state.fieldErrors?.reason;
  const next = Math.min(strikes.length, 2);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Advertencias por cancelaciones</CardTitle>
        <CardDescription>
          Vigentes por 90 días. {strikes.length === 0 ? "No tiene ninguna." : `Tiene ${strikes.length} de 3.`} Las ve el comercio en su panel.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {strikes.length > 0 && (
          <ol className="grid gap-1 text-sm">
            {strikes.map((s) => (
              <li key={s.createdAt}>
                <span className="font-medium">{s.level}.</span> {s.reason} <span className="text-muted-foreground">· {formatDateTime(s.createdAt)}</span>
              </li>
            ))}
          </ol>
        )}
        {approved && strikes.length < 3 && (
          <form key={formKey(state.values)} action={action} className="grid max-w-xl gap-3">
            {state.message && !reasonError && (
              <Alert variant="destructive">
                <AlertDescription>{state.message}</AlertDescription>
              </Alert>
            )}
            <FormField id="strike-reason" label="Motivo" error={reasonError} hint={`Lo ve el comercio. ${NEXT_STEP[next]}`}>
              <textarea
                {...fieldA11y("strike-reason", reasonError, true)}
                name="reason"
                defaultValue={state.values?.reason ?? ""}
                rows={2}
                required
                minLength={5}
                maxLength={300}
                className={TEXTAREA}
              />
            </FormField>
            <div>
              <SubmitButton pendingText="Registrando…">{strikes.length === 2 ? "Advertir y pausar el local" : "Registrar advertencia"}</SubmitButton>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** Cancelar un pedido en curso a pedido del comercio, pasados los 5 minutos de aceptado (ADR 0038). */
export function CancelOrderCard({ merchantId }: { merchantId: string }) {
  const [state, action] = useActionState(cancelMerchantOrder.bind(null, merchantId), initialFormState);
  const err = state.fieldErrors ?? {};

  return (
    <Card>
      <CardHeader>
        <CardTitle>Cancelar un pedido en curso</CardTitle>
        <CardDescription>
          Pasados 5 minutos de aceptado, el comercio ya no puede cancelar solo. Si te lo pide, cancelalo acá con el código del pedido. Cuenta como
          cancelación del comercio y se le pregunta al cliente si se lo entregaron igual.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form key={formKey(state.values)} action={action} className="grid max-w-xl gap-3">
          {state.saved && <p className="text-sm font-medium">Pedido cancelado.</p>}
          {state.message && (
            <Alert variant="destructive">
              <AlertDescription>{state.message}</AlertDescription>
            </Alert>
          )}
          <FormField id="cancel-code" label="Código del pedido" error={err.code}>
            <Input {...fieldA11y("cancel-code", err.code)} name="code" defaultValue={state.values?.code ?? ""} required placeholder="P-7K3Q" className="max-w-40 uppercase" />
          </FormField>
          <FormField id="cancel-reason" label="Motivo" error={err.reason} hint="Lo ve el cliente.">
            <textarea
              {...fieldA11y("cancel-reason", err.reason, true)}
              name="reason"
              defaultValue={state.values?.reason ?? ""}
              rows={2}
              required
              minLength={5}
              maxLength={300}
              className={TEXTAREA}
            />
          </FormField>
          <div>
            <SubmitButton pendingText="Cancelando…">Cancelar pedido</SubmitButton>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
