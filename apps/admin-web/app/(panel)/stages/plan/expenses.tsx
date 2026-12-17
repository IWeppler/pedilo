"use client";

import type { LaunchPlanAdmin } from "@pedilo/api-client";
import { EXPENSE_CATEGORY_LABELS, formatARSWhole, PAID_BY_LABELS } from "@pedilo/domain";
import { formKey, type FormState, initialFormState } from "@pedilo/web-utils";
import { useActionState, useState, useTransition } from "react";

import { FormField, fieldA11y } from "@/components/form-field";
import { NativeSelect } from "@/components/native-select";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { addExpense, deleteExpense } from "./actions";

type Expense = LaunchPlanAdmin["expenses"][number];

export function Expenses({ expenses }: { expenses: Expense[] }) {
  const [state, formAction] = useActionState<FormState, FormData>(addExpense, initialFormState);
  const v = state.values;
  const err = state.fieldErrors ?? {};
  return (
    <div className="grid gap-4">
      <form key={formKey(v) + expenses.length} action={formAction} className="flex flex-wrap items-end gap-4">
        <FormField id="spentOn" label="Fecha" error={err.spentOn}>
          <Input {...fieldA11y("spentOn", err.spentOn)} type="date" defaultValue={v?.spentOn ?? ""} className="w-40" />
        </FormField>
        <FormField id="category" label="En qué" error={err.category}>
          <NativeSelect id="category" name="category" defaultValue={v?.category ?? "ADS"}>
            {Object.entries(EXPENSE_CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="paidBy" label="Quién lo pagó" error={err.paidBy}>
          <NativeSelect id="paidBy" name="paidBy" defaultValue={v?.paidBy ?? "INVESTOR"}>
            {Object.entries(PAID_BY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="amount" label="Monto ($)" error={err.amount}>
          <Input {...fieldA11y("amount", err.amount)} inputMode="numeric" defaultValue={v?.amount ?? ""} className="w-32" />
        </FormField>
        <FormField id="note" label="Detalle">
          <Input id="note" name="note" maxLength={200} defaultValue={v?.note ?? ""} className="w-56" />
        </FormField>
        <SubmitButton>Anotar gasto</SubmitButton>
      </form>
      {state.message && (
        <p className="text-sm text-destructive" role="alert">
          {state.message}
        </p>
      )}
      {expenses.length > 0 && (
        <ul className="divide-y rounded-lg border text-sm">
          {expenses.map((e) => (
            <ExpenseRow key={e.id} expense={e} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ExpenseRow({ expense: e }: { expense: Expense }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
      <span className="tabular-nums">{e.spentOn.split("-").reverse().join("/")}</span>
      <span className="min-w-0 flex-1">
        {EXPENSE_CATEGORY_LABELS[e.category]}
        {e.note && <span className="text-muted-foreground">: {e.note}</span>}
      </span>
      <span className="text-muted-foreground">Pagó: {PAID_BY_LABELS[e.paidBy].toLowerCase()}</span>
      <span className="font-medium tabular-nums">{formatARSWhole(e.amountMinor)}</span>
      {confirming ? (
        <span className="flex gap-2">
          <Button size="sm" variant="destructive" disabled={pending} onClick={() => startTransition(async () => setError((await deleteExpense(e.id)).error))}>
            Sí, borrarlo
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>
            Cancelar
          </Button>
        </span>
      ) : (
        <Button size="sm" variant="outline" aria-label={`Borrar el gasto de ${formatARSWhole(e.amountMinor)}`} onClick={() => setConfirming(true)}>
          Borrar
        </Button>
      )}
      {error && <span className="w-full text-destructive">{error}</span>}
    </li>
  );
}
