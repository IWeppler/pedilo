import type { SponsorReport } from "@pedilo/api-client";
import { GOAL_METRIC_LABELS, type GoalMetric, PLAN_CATEGORIES, PLAN_CATEGORY_LABELS } from "@pedilo/domain";

type Plan = NonNullable<SponsorReport["plan"]>;
type Stage = Plan["stages"][number];

const number = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
const money = (minor: number) => `${minor < 0 ? "−" : ""}$${number.format(Math.round(Math.abs(minor) / 100))}`;
const percent = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 0 });
const goalValue = (metric: GoalMetric, value: number) =>
  metric === "REPEAT_RATE" ? percent.format(value) : metric === "COST_PER_BUYER" ? money(value) : number.format(value);
const day = (iso: string) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`;
const weeks = (n: number) => `${n} ${n === 1 ? "semana" : "semanas"}`;
const months = (n: number) => `${n} ${n === 1 ? "mes" : "meses"}`;

const RESULT = { NO_DATA: "Sin datos", MET: "Se cumplió", CLOSE: "Quedó cerca", ALERT: "No se cumplió" } as const;
/** Con la etapa en curso todavía no hay resultado. */
const SO_FAR = { NO_DATA: "Sin datos", MET: "Se cumple", CLOSE: "Cerca", ALERT: "Todavía lejos" } as const;

/** Cuánta plata hace falta, cuándo, para qué y si se cumple lo prometido (ADR 0088). */
export function InvestmentPlan({ plan }: { plan: Plan }) {
  const spend = plan.stages.at(-1)?.cumulativeMinor ?? 0;
  const decision = plan.stages[plan.decisionAfterStage - 1];
  return (
    <>
      <section>
        <h2>Cuánto hace falta y cuándo</h2>
        <p className="report-key">
          Hasta {money(plan.totalMinor)} en {weeks(plan.stages.reduce((n, s) => n + s.weeks, 0))}.
        </p>
        {decision && (
          <p>
            Para saber si funciona alcanza con {money(plan.untilDecisionMinor)}. Al terminar «{decision.name}» se decide si se sigue.
          </p>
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
              {PLAN_CATEGORIES.map((c) => (
                <tr key={c}>
                  <th scope="row">{PLAN_CATEGORY_LABELS[c]}</th>
                  {plan.stages.map((s, i) => (
                    <td key={i} className="num">
                      {money(s.amounts[c])}
                    </td>
                  ))}
                  <td className="num">{money(plan.stages.reduce((n, s) => n + s.amounts[c], 0))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total sin la reserva</th>
                {plan.stages.map((s, i) => (
                  <td key={i} className="num">
                    {money(s.budgetMinor)}
                  </td>
                ))}
                <td className="num">{money(spend)}</td>
              </tr>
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
          <p>Son tres supuestos para comparar, no pronósticos. El piloto dice a cuál nos parecemos.</p>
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
                  <th scope="col">Se recupera</th>
                </tr>
              </thead>
              <tbody>
                {plan.scenarios.map((s) => (
                  <tr key={s.name}>
                    <th scope="row">{s.name}</th>
                    <td className="num">{money(s.incomeMinor)}</td>
                    <td className="num">{money(s.monthlyMinor)}</td>
                    <td>{s.recoveryMonths === null ? "No se recupera" : `${months(s.recoveryMonths)} después del plan`}</td>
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
    </>
  );
}

function StagePlan({ stage: s }: { stage: Stage }) {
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
                const lowerIsBetter = g.metric === "COST_PER_BUYER";
                return (
                  <tr key={g.metric}>
                    <th scope="row">{GOAL_METRIC_LABELS[g.metric]}</th>
                    <td className="num">
                      {goalValue(g.metric, g.goal)} {lowerIsBetter ? "o menos" : "o más"}
                    </td>
                    <td className="num">
                      {lowerIsBetter ? "Más de" : "Menos de"} {goalValue(g.metric, g.alert)}
                    </td>
                    {started && (
                      <>
                        <td className="num">{g.value === null ? "" : goalValue(g.metric, g.value)}</td>
                        <td>{(s.state === "DONE" ? RESULT : SO_FAR)[g.status]}</td>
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
    </div>
  );
}
