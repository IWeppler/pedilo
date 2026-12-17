"use client";

import {
  formatARSWhole,
  GOAL_METRIC_LABELS,
  type GoalMetric,
  goalUnit,
  hasValidation,
  type LaunchPlan,
  PLAN_CATEGORIES,
  PLAN_CATEGORY_LABELS,
  type PlanStage,
  planTotals,
  STAGE_DECISION_LABELS,
  withValidation,
} from "@pedilo/domain";
import { minorToPesosInput, parsePesosToMinor } from "@pedilo/web-utils";
import { createContext, type ReactNode, useContext, useId, useState, useTransition } from "react";

import { NativeSelect } from "@/components/native-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { savePlan } from "./actions";

const emptyStage = (): PlanStage => ({
  name: "",
  weeks: 4,
  startsOn: null,
  endsOn: null,
  work: "",
  expected: "",
  requestedWhen: "",
  decision: "",
  chargesServiceFee: false,
  chargesSubscription: false,
  amounts: { CONTENT: 0, ADS: 0, PROMOS: 0, PRINT: 0, INFRA: 0, TAX: 0 },
  goals: [],
});
const emptyPlan = (): LaunchPlan => ({
  stages: [emptyStage()],
  decisionAfterStage: 1,
  ownCategories: [],
  usdRateMinor: 170_000,
  reserveMinor: 0,
  fixedMonthlyMinor: 0,
  serviceFeeMinor: 30_000,
  subscriptionMinor: 2_500_000,
  charges: [],
  scenarios: [],
  pending: [],
  assumptions: [],
});

/** Los montos se guardan en pesos. En dólares, se convierten con el valor del plan. */
const UsdRate = createContext<number | null>(null);

const replaceAt = <T,>(list: T[], index: number, value: T) => list.map((item, i) => (i === index ? value : item));
const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);

export function PlanEditor({ plan: saved }: { plan: LaunchPlan | null }) {
  const [plan, setPlan] = useState<LaunchPlan>(saved ?? emptyPlan);
  const [inUsd, setInUsd] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ plan: LaunchPlan; error: string | null } | null>(null);
  const set = (change: Partial<LaunchPlan>) => setPlan((p) => ({ ...p, ...change }));
  const setStage = (i: number, change: Partial<PlanStage>) => setPlan((p) => ({ ...p, stages: replaceAt(p.stages, i, { ...p.stages[i]!, ...change }) }));
  const totals = planTotals(plan);
  const current = result?.plan === plan ? result : null;
  const rate = inUsd && plan.usdRateMinor > 0 ? plan.usdRateMinor : null;
  const money = (minor: number) => (rate ? `US$ ${Math.round(minor / rate).toLocaleString("es-AR")}` : formatARSWhole(minor));

  return (
    <UsdRate value={rate}>
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const { error } = await savePlan(plan);
          setResult({ plan, error });
        });
      }}
    >
      <Card>
        <CardContent className="grid gap-5">
          <Row>
            <div className="grid gap-1.5">
              <Label htmlFor="currency">Ver y cargar los montos en</Label>
              <NativeSelect id="currency" className="w-40" value={inUsd ? "USD" : "ARS"} onChange={(e) => setInUsd(e.target.value === "USD")}>
                <option value="ARS">Pesos</option>
                <option value="USD">Dólares</option>
              </NativeSelect>
            </div>
            <Parsed label="Valor del dólar ($)" value={plan.usdRateMinor} onChange={(usdRateMinor) => set({ usdRateMinor })} show={minorToPesosInput} parse={parsePesosToMinor} />
          </Row>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Qué pagás vos y no se le pide al inversor</legend>
            <Row>
              {PLAN_CATEGORIES.map((c) => (
                <Check
                  key={c}
                  label={PLAN_CATEGORY_LABELS[c]}
                  checked={plan.ownCategories.includes(c)}
                  onChange={(own) => set({ ownCategories: own ? [...plan.ownCategories, c] : plan.ownCategories.filter((x) => x !== c) })}
                />
              ))}
            </Row>
          </fieldset>
        </CardContent>
      </Card>
      {!hasValidation(plan) && plan.stages.length < 6 && (
        <Card>
          <CardHeader>
            <CardTitle>Falta la etapa de Validación</CardTitle>
            <p className="text-sm text-muted-foreground">
              Va antes de las demás y mide las encuestas: 200 clientes encuestados, 100 que dejaron su contacto y 15 comercios interesados. No suma
              presupuesto. Además, los comercios pasan a contarse cuando están listos para vender, y la primera etapa con pedidos mide que no haya más de 5%
              con problemas. Podés cambiar todo antes de guardar.
            </p>
          </CardHeader>
          <CardContent>
            <Button type="button" onClick={() => setPlan(withValidation)}>
              Agregar Validación
            </Button>
          </CardContent>
        </Card>
      )}
      {plan.stages.map((s, i) => (
        <Card key={i}>
          <CardHeader>
            <CardTitle>
              Etapa {i + 1}, se piden {money(totals.stages[i]!.budgetMinor)}
            </CardTitle>
            {totals.stages[i]!.ownMinor > 0 && <p className="text-sm text-muted-foreground">Vos pagás {money(totals.stages[i]!.ownMinor)}.</p>}
          </CardHeader>
          <CardContent className="grid gap-5">
            <Row>
              <Text label="Nombre" value={s.name} onChange={(name) => setStage(i, { name })} required />
              <NumberField label="Semanas" value={s.weeks} onChange={(weeks) => setStage(i, { weeks: Math.round(weeks) })} />
              <DateField label="Empieza" value={s.startsOn} onChange={(startsOn) => setStage(i, { startsOn })} />
              <DateField label="Termina" value={s.endsOn} onChange={(endsOn) => setStage(i, { endsOn })} />
              <Text label="Cuándo se pide la plata" value={s.requestedWhen} onChange={(requestedWhen) => setStage(i, { requestedWhen })} />
            </Row>
            <Row>
              {PLAN_CATEGORIES.map((c) => (
                <MoneyField key={c} label={`${PLAN_CATEGORY_LABELS[c]}`} value={s.amounts[c]} onChange={(n) => setStage(i, { amounts: { ...s.amounts, [c]: n } })} />
              ))}
            </Row>
            <Row>
              <Check label="Se cobra la tarifa de servicio" checked={s.chargesServiceFee} onChange={(chargesServiceFee) => setStage(i, { chargesServiceFee })} />
              <Check label="Se cobra la cuota a los comercios" checked={s.chargesSubscription} onChange={(chargesSubscription) => setStage(i, { chargesSubscription })} />
            </Row>
            <Area label="Qué se hace" value={s.work} onChange={(work) => setStage(i, { work })} />
            <Area label="Qué esperamos obtener" value={s.expected} onChange={(expected) => setStage(i, { expected })} />
            <Goals stage={s} onChange={(goals) => setStage(i, { goals })} />
            {!!s.decisions?.length && (
              <div className="grid gap-2 text-sm">
                <p className="font-medium">Decisiones tomadas</p>
                <ul className="grid gap-2">
                  {s.decisions.map((d, j) => (
                    <li key={j} className="flex flex-wrap items-center gap-3">
                      <span className="min-w-0 break-words">
                        {STAGE_DECISION_LABELS[d.decision]}: {d.reason}
                      </span>
                      <Button type="button" size="sm" variant="outline" onClick={() => setStage(i, { decisions: without(s.decisions!, j) })}>
                        Quitar
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground">Si quitás una, revisá también las fechas de esta etapa y la siguiente.</p>
              </div>
            )}
            <Area label="Qué pasa al terminar" value={s.decision} onChange={(decision) => setStage(i, { decision })} />
            {plan.stages.length > 1 && (
              <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => set({ stages: without(plan.stages, i), decisionAfterStage: Math.min(plan.decisionAfterStage, plan.stages.length - 1) })}>
                Quitar la etapa {i + 1}
              </Button>
            )}
          </CardContent>
        </Card>
      ))}
      {plan.stages.length < 6 && (
        <Button type="button" variant="outline" className="w-fit" onClick={() => set({ stages: [...plan.stages, emptyStage()] })}>
          Agregar etapa
        </Button>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Se piden {money(totals.totalMinor)} en total</CardTitle>
          <p className="text-sm text-muted-foreground">Antes de decidir se gastan {money(totals.untilDecisionMinor)}. Vos pagás aparte {money(totals.ownMinor)}.</p>
        </CardHeader>
        <CardContent className="grid gap-5">
          <Row>
            <MoneyField label="Reserva" value={plan.reserveMinor} onChange={(reserveMinor) => set({ reserveMinor })} />
            <NumberField label="Se decide después de la etapa" value={plan.decisionAfterStage} onChange={(n) => set({ decisionAfterStage: Math.round(n) })} />
            <MoneyField label="Gastos fijos por mes" value={plan.fixedMonthlyMinor} onChange={(fixedMonthlyMinor) => set({ fixedMonthlyMinor })} />
            <MoneyField label="Tarifa por pedido" value={plan.serviceFeeMinor} onChange={(serviceFeeMinor) => set({ serviceFeeMinor })} />
            <MoneyField label="Cuota por comercio" value={plan.subscriptionMinor} onChange={(subscriptionMinor) => set({ subscriptionMinor })} />
          </Row>
        </CardContent>
      </Card>

      <ListCard
        title="Escenarios"
        items={plan.scenarios}
        add={() => ({ name: "", ordersPerDay: plan.stages.map(() => 0), payingMerchants: 0 })}
        max={4}
        onChange={(scenarios) => set({ scenarios })}
        render={(sc, change) => (
          <Row>
            <Text label="Nombre" value={sc.name} onChange={(name) => change({ ...sc, name })} required />
            {plan.stages.map((s, i) => (
              <NumberField
                key={i}
                label={`Pedidos por día, etapa ${i + 1}`}
                value={sc.ordersPerDay[i] ?? 0}
                onChange={(n) => change({ ...sc, ordersPerDay: plan.stages.map((_, j) => (j === i ? n : (sc.ordersPerDay[j] ?? 0))) })}
              />
            ))}
            <NumberField label="Comercios que pagan" value={sc.payingMerchants} onChange={(n) => change({ ...sc, payingMerchants: Math.round(n) })} />
          </Row>
        )}
      />
      <ListCard
        title="Qué cobra Voyya y desde cuándo"
        items={plan.charges}
        add={() => ({ what: "", detail: "" })}
        max={10}
        onChange={(charges) => set({ charges })}
        render={(c, change) => (
          <>
            <Text label="Qué" value={c.what} onChange={(what) => change({ ...c, what })} />
            <Area label="Detalle" value={c.detail} onChange={(detail) => change({ ...c, detail })} />
          </>
        )}
      />
      <ListCard
        title="Qué falta resolver"
        items={plan.pending}
        add={() => ({ title: "", detail: "" })}
        max={20}
        onChange={(list) => set({ pending: list })}
        render={(p, change) => (
          <>
            <Text label="Tema" value={p.title} onChange={(title) => change({ ...p, title })} />
            <Area label="Detalle" value={p.detail} onChange={(detail) => change({ ...p, detail })} />
          </>
        )}
      />
      <ListCard
        title="De dónde salen los números"
        items={plan.assumptions}
        add={() => ""}
        max={20}
        onChange={(assumptions) => set({ assumptions })}
        render={(a, change) => <Area label="Supuesto" value={a} onChange={change} />}
      />

      <div className="sticky bottom-0 flex flex-wrap items-center gap-4 border-t bg-background py-4">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar plan"}
        </Button>
        <p role="status" className={current?.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {current && (current.error ?? "Guardado.")}
        </p>
      </div>
    </form>
    </UsdRate>
  );
}

function Goals({ stage, onChange }: { stage: PlanStage; onChange: (goals: PlanStage["goals"]) => void }) {
  const free = (Object.keys(GOAL_METRIC_LABELS) as GoalMetric[]).filter((m) => !stage.goals.some((g) => g.metric === m));
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-2 text-sm font-medium">Metas</legend>
      {stage.goals.map((g, i) => {
        const Field = goalUnit(g.metric) === "money" ? MoneyField : NumberField;
        const scale = goalUnit(g.metric) === "percent" ? 100 : 1;
        const unit = scale === 100 ? " (%)" : "";
        return (
          <div key={g.metric} className="flex flex-wrap items-end gap-4">
            <p className="w-64 pb-2 text-sm">{GOAL_METRIC_LABELS[g.metric]}</p>
            <Field label={`Meta${unit}`} value={Math.round(g.goal * scale * 100) / 100} onChange={(n) => onChange(replaceAt(stage.goals, i, { ...g, goal: n / scale }))} />
            <Field label={`Alerta${unit}`} value={Math.round(g.alert * scale * 100) / 100} onChange={(n) => onChange(replaceAt(stage.goals, i, { ...g, alert: n / scale }))} />
            <Button type="button" size="sm" variant="outline" aria-label={`Quitar la meta ${GOAL_METRIC_LABELS[g.metric]}`} onClick={() => onChange(without(stage.goals, i))}>
              Quitar
            </Button>
          </div>
        );
      })}
      {free.length > 0 && (
        <NativeSelect aria-label="Agregar una meta" className="w-72" value="" onChange={(e) => onChange([...stage.goals, { metric: e.target.value as GoalMetric, goal: 0, alert: 0 }])}>
          <option value="">Agregar una meta…</option>
          {free.map((m) => (
            <option key={m} value={m}>
              {GOAL_METRIC_LABELS[m]}
            </option>
          ))}
        </NativeSelect>
      )}
    </fieldset>
  );
}

function ListCard<T>({
  title,
  items,
  add,
  max,
  onChange,
  render,
}: {
  title: string;
  items: T[];
  add: () => T;
  max: number;
  onChange: (items: T[]) => void;
  render: (item: T, change: (item: T) => void) => ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        {items.map((item, i) => (
          <div key={i} className="grid gap-3 border-b pb-5">
            {render(item, (next) => onChange(replaceAt(items, i, next)))}
            <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => onChange(without(items, i))}>
              Quitar
            </Button>
          </div>
        ))}
        {items.length < max && (
          <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => onChange([...items, add()])}>
            Agregar
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-end gap-4">{children}</div>;

function Labeled({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

interface FieldProps<T> {
  label: string;
  value: T;
  onChange: (value: T) => void;
}

const Text = ({ label, value, onChange, required }: FieldProps<string> & { required?: boolean }) => (
  <Labeled label={label}>{(id) => <Input id={id} className="w-64" maxLength={200} value={value} required={required} onChange={(e) => onChange(e.target.value)} />}</Labeled>
);

const DateField = ({ label, value, onChange }: FieldProps<string | null>) => (
  <Labeled label={label}>{(id) => <Input id={id} type="date" className="w-40" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} />}</Labeled>
);

const Area = ({ label, value, onChange }: FieldProps<string>) => (
  <Labeled label={label}>
    {(id) => (
      <textarea
        id={id}
        rows={3}
        maxLength={600}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full max-w-3xl rounded-lg border border-input bg-transparent px-2.5 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
      />
    )}
  </Labeled>
);

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" className="size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

/** Mientras se escribe muestra el texto tal cual; avisa el número solo cuando es válido. */
function Parsed({ label, value, onChange, show, parse }: FieldProps<number> & { show: (n: number) => string; parse: (text: string) => number | undefined }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Labeled label={label}>
      {(id) => (
        <Input
          id={id}
          inputMode="decimal"
          className="w-36"
          value={draft ?? show(value)}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = e.target.value.trim() === "" ? 0 : parse(e.target.value);
            if (n !== undefined && Number.isFinite(n) && n >= 0) onChange(n);
          }}
          onBlur={() => setDraft(null)}
        />
      )}
    </Labeled>
  );
}

const NumberField = (props: FieldProps<number>) => <Parsed {...props} show={(n) => String(n).replace(".", ",")} parse={(t) => Number(t.replace(",", "."))} />;
function MoneyField({ label, ...props }: FieldProps<number>) {
  const rate = useContext(UsdRate);
  if (!rate) return <Parsed label={`${label} ($)`} {...props} show={minorToPesosInput} parse={parsePesosToMinor} />;
  return (
    <Parsed
      label={`${label} (US$)`}
      {...props}
      show={(n) => String(Math.round((n / rate) * 100) / 100).replace(".", ",")}
      parse={(text) => {
        const cents = parsePesosToMinor(text);
        return cents === undefined ? undefined : Math.round((cents / 100) * rate);
      }}
    />
  );
}
