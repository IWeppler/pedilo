"use client";

import type { SponsorReport } from "@pedilo/api-client";
import { GOAL_METRIC_LABELS, type GoalMetric, goalStatusLabel, goalUnit, lowerIsBetter, PLAN_CATEGORIES, PLAN_CATEGORY_LABELS, STAGE_DECISION_LABELS } from "@pedilo/domain";
import { createContext, useContext, useState } from "react";

type Plan = NonNullable<SponsorReport["plan"]>;
type Stage = Plan["stages"][number];

const number = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
type Currency = "ARS" | "USD";
type Money = (minor: number) => string;
const sign = (minor: number) => (minor < 0 ? "−" : "");
const inPesos: Money = (minor) => `${sign(minor)}$${number.format(Math.round(Math.abs(minor) / 100))}`;
const MoneyContext = createContext<Money>(inPesos);
const percent = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 0 });
const goalValue = (money: Money, metric: GoalMetric, value: number) =>
  ({ percent: () => percent.format(value), money: () => money(value), number: () => number.format(value) })[goalUnit(metric)]();
const day = (iso: string) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`;
const weeks = (n: number) => `${n} ${n === 1 ? "semana" : "semanas"}`;
const recovery = (n: number | null) =>
  n === null ? "No vuelve" : n === 0 ? "Durante el plan" : `${n} ${n === 1 ? "mes" : "meses"} después`;

/** Cuánta plata hace falta, cuándo, para qué y si se cumple lo prometido (ADR 0088). */
export function InvestmentPlan({ plan }: { plan: Plan }) {
  const [currency, setCurrency] = useState<Currency>("ARS");
  const money: Money =
    currency === "ARS" ? inPesos : (minor) => `${sign(minor)}US$ ${number.format(Math.round(Math.abs(minor) / plan.usdRateMinor))}`;
  const own = plan.ownCategories;
  const total = (c: (typeof PLAN_CATEGORIES)[number]) => plan.stages.reduce((n, s) => n + s.amounts[c], 0);
  const decision = plan.stages[plan.decisionAfterStage - 1];
  return (
    <MoneyContext value={money}>
      <section>
        <h2>Cuánto hace falta y cuándo</h2>
        <fieldset className="field currency no-print">
          <legend>Ver los montos en</legend>
          <div className="choices">
            {(["ARS", "USD"] as const).map((c) => (
              <label key={c}>
                <input type="radio" name="currency" checked={currency === c} onChange={() => setCurrency(c)} />
                <span>{c === "ARS" ? "Pesos" : "Dólares"}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="small">Dólar a {inPesos(plan.usdRateMinor)}.</p>
        <p className="report-key">
          Hasta {money(plan.totalMinor)} en {weeks(plan.stages.reduce((n, s) => n + s.weeks, 0))}.
        </p>
        {decision && (
          <p>
            Para saber si funciona alcanza con {money(plan.untilDecisionMinor)}. Al terminar «{decision.name}» se decide si se sigue.
          </p>
        )}
        {plan.ownMinor > 0 && (
          <p>Además hay {money(plan.ownMinor)} que no se piden: los paga quien lleva Voyya. Van en la tabla para saber cuánto cuesta todo.</p>
        )}
        <div className="report-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Etapa</th>
                <th scope="col">Cuándo se pide</th>
                <th scope="col" className="num">
                  Monto
                </th>
                <th scope="col" className="num">
                  Acumulado
                </th>
              </tr>
            </thead>
            <tbody>
              {plan.stages.map((s, i) => (
                <tr key={i}>
                  <th scope="row">{s.name}</th>
                  <td>{s.requestedWhen}</td>
                  <td className="num">{money(s.budgetMinor)}</td>
                  <td className="num">{money(s.cumulativeMinor)}</td>
                </tr>
              ))}
              {plan.reserveMinor > 0 && (
                <tr>
                  <th scope="row">Reserva</th>
                  <td>Solo si aparece un imprevisto</td>
                  <td className="num">{money(plan.reserveMinor)}</td>
                  <td className="num">{money(plan.totalMinor)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>En qué se usa</h2>
        <div className="report-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Destino</th>
                {plan.stages.map((s, i) => (
                  <th key={i} scope="col" className="num">
                    {s.name}
                  </th>
                ))}
                <th scope="col" className="num">
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {PLAN_CATEGORIES.filter((c) => !own.includes(c)).map((c) => (
                <CategoryRow key={c} label={PLAN_CATEGORY_LABELS[c]} amounts={plan.stages.map((s) => s.amounts[c])} total={total(c)} />
              ))}
              <CategoryRow label="Se pide, sin la reserva" strong amounts={plan.stages.map((s) => s.budgetMinor)} total={plan.investedMinor} />
              {PLAN_CATEGORIES.filter((c) => own.includes(c)).map((c) => (
                <CategoryRow key={c} label={PLAN_CATEGORY_LABELS[c]} amounts={plan.stages.map((s) => s.amounts[c])} total={total(c)} />
              ))}
              {plan.ownMinor > 0 && <CategoryRow label="Lo paga quien lleva Voyya" strong amounts={plan.stages.map((s) => s.ownMinor)} total={plan.ownMinor} />}
            </tbody>
            <tfoot>
              <CategoryRow
                label="Todo lo que se gasta"
                amounts={plan.stages.map((s) => s.budgetMinor + s.ownMinor)}
                total={plan.investedMinor + plan.ownMinor}
              />
            </tfoot>
          </table>
        </div>
      </section>

      <section>
        <h2>Qué se hace y qué tiene que pasar</h2>
        {plan.stages.map((s, i) => (
          <StagePlan key={i} stage={s} />
        ))}
      </section>

      {plan.charges.length > 0 && (
        <section>
          <h2>Cuándo empieza a cobrar Voyya</h2>
          <dl className="plan-notes">
            {plan.charges.map((c) => (
              <div key={c.what}>
                <dt>{c.what}</dt>
                <dd>{c.detail}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {plan.scenarios.length > 0 && (
        <section>
          <h2>Cuándo vuelve la plata</h2>
          <p>Son supuestos para comparar, no pronósticos. El piloto dice a cuál nos parecemos.</p>
          <p>
            La cuenta se hace sobre los {money(plan.investedMinor)} del plan completo. Si se usa la reserva, tarda más.
            {decision && ` Si se frena en «${decision.name}», no vuelve nada: lo máximo que se pierde son ${money(plan.untilDecisionMinor)}.`}
          </p>
          <div className="report-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Escenario</th>
                  <th scope="col" className="num">
                    Entra durante el plan
                  </th>
                  <th scope="col" className="num">
                    Queda por mes después
                  </th>
                  <th scope="col">Vuelve lo invertido</th>
                  {plan.ownMinor > 0 && <th scope="col">Vuelve todo lo gastado</th>}
                </tr>
              </thead>
              <tbody>
                {plan.scenarios.map((s) => (
                  <tr key={s.name}>
                    <th scope="row">{s.name}</th>
                    <td className="num">{money(s.incomeMinor)}</td>
                    <td className="num">{money(s.monthlyMinor)}</td>
                    <td>{recovery(s.recoveryMonths)}</td>
                    {plan.ownMinor > 0 && <td>{recovery(s.recoveryAllMonths)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {plan.pending.length > 0 && (
        <section>
          <h2>Qué falta resolver</h2>
          <dl className="plan-notes">
            {plan.pending.map((p) => (
              <div key={p.title}>
                <dt>{p.title}</dt>
                <dd>{p.detail}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {plan.assumptions.length > 0 && (
        <section>
          <h2>De dónde salen los números</h2>
          <div className="plan-notes">
            {plan.assumptions.map((a) => (
              <p key={a}>{a}</p>
            ))}
          </div>
        </section>
      )}
    </MoneyContext>
  );
}

function CategoryRow({ label, amounts, total, strong }: { label: string; amounts: number[]; total: number; strong?: boolean }) {
  const money = useContext(MoneyContext);
  return (
    <tr className={strong ? "subtotal" : undefined}>
      <th scope="row">{label}</th>
      {amounts.map((n, i) => (
        <td key={i} className="num">
          {money(n)}
        </td>
      ))}
      <td className="num">{money(total)}</td>
    </tr>
  );
}

function StagePlan({ stage: s }: { stage: Stage }) {
  const money = useContext(MoneyContext);
  const started = s.state !== "PLANNED";
  return (
    <div className="plan-stage">
      <h3>
        {s.name}, {weeks(s.weeks)}
      </h3>
      <p>
        {s.state === "PLANNED"
          ? s.startsOn
            ? `Empieza el ${day(s.startsOn)}.`
            : "Todavía no tiene fecha."
          : s.state === "RUNNING"
            ? `En curso desde el ${day(s.startsOn!)}.`
            : `Terminó el ${day(s.endsOn!)}.`}
        {started && ` Se gastaron ${money(s.spentMinor)} de ${money(s.budgetMinor)} y entraron ${money(s.incomeMinor)}.`}
        {started && s.ownSpentMinor > 0 && ` Aparte, quien lleva Voyya pagó ${money(s.ownSpentMinor)}.`}
      </p>
      {s.work && <p>{s.work}</p>}
      {s.expected && (
        <p>
          <strong>Qué esperamos:</strong> {s.expected}
        </p>
      )}
      {s.goals.length > 0 && (
        <div className="report-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Qué se mide</th>
                <th scope="col" className="num">
                  Meta
                </th>
                <th scope="col" className="num">
                  Alerta
                </th>
                {started && (
                  <>
                    <th scope="col" className="num">
                      Hoy
                    </th>
                    <th scope="col">Resultado</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {s.goals.map((g) => {
                const lower = lowerIsBetter(g.metric);
                return (
                  <tr key={g.metric}>
                    <th scope="row">{GOAL_METRIC_LABELS[g.metric]}</th>
                    <td className="num">
                      {goalValue(money, g.metric, g.goal)} {lower ? "o menos" : "o más"}
                    </td>
                    <td className="num">
                      {lower ? "Más de" : "Menos de"} {goalValue(money, g.metric, g.alert)}
                    </td>
                    {started && (
                      <>
                        <td className="num">{g.value === null ? "" : goalValue(money, g.metric, g.value)}</td>
                        <td>{goalStatusLabel(g.status, s.state === "DONE")}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {s.decision && (
        <p>
          <strong>Al terminar:</strong> {s.decision}
        </p>
      )}
      {s.decisions.map((d, i) => (
        <p key={i}>
          <strong>
            Decisión del {day(d.decidedOn)}, {STAGE_DECISION_LABELS[d.decision].toLowerCase()}:
          </strong>{" "}
          {d.reason}
        </p>
      ))}
    </div>
  );
}
