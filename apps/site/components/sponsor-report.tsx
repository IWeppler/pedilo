"use client";

import { ApiError, createApiClient, type SponsorReport as Report, unwrap } from "@pedilo/api-client";
import { formatARSWhole, INTEREST_CATEGORY_LABELS, type SurveyAudience, surveyQuestions, WOULD_USE_LABELS } from "@pedilo/domain";
import { type ReactNode, useEffect, useState } from "react";

import { API_URL, LAUNCH_CITY } from "@/lib/config";

import { InvestmentPlan } from "./investment-plan";

const api = createApiClient({ baseUrl: API_URL });
const number = new Intl.NumberFormat("es-AR");
const plural = (n: number, one: string, many: string) => `${number.format(n)} ${n === 1 ? one : many}`;
const longDate = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });
/** «2026-12-14» es un día, no un instante: al mediodía no cambia con el huso horario. */
const day = (iso: string) => new Date(`${iso}T12:00:00-03:00`);
const shortDate = (iso: string) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`;

type State = { status: "loading" } | { status: "ready"; report: Report } | { status: "closed" } | { status: "failed" };

async function load(): Promise<State> {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("t") ?? "";
  if (token.length < 20) return { status: "closed" };
  try {
    const report = await unwrap(api.GET("/v1/public/sponsor-report", { params: { header: { "x-report-token": token } } }));
    return { status: "ready", report };
  } catch (err) {
    return { status: err instanceof ApiError && err.status === 404 ? "closed" : "failed" };
  }
}

export function SponsorReport() {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let current = true;
    void load().then((next) => current && setState(next));
    return () => {
      current = false;
    };
  }, []);

  if (state.status === "ready") return <Content report={state.report} />;
  return (
    <section className="report wrap" aria-live="polite">
      {state.status === "loading" && <p>Cargando el informe…</p>}
      {state.status === "closed" && (
        <>
          <h1>Este link ya no funciona</h1>
          <p className="lead">Venció o lo dieron de baja. Pedile uno nuevo a quien te lo mandó.</p>
        </>
      )}
      {state.status === "failed" && (
        <>
          <h1>No pudimos cargar el informe</h1>
          <p className="lead">Revisá tu conexión y volvé a intentar.</p>
          <button className="button" type="button" onClick={() => window.location.reload()}>
            Reintentar
          </button>
        </>
      )}
    </section>
  );
}

function Content({ report: { label, generatedAt, plan, declared, actual } }: { report: Report }) {
  const { CUSTOMER: customers, MERCHANT: merchants, COURIER: couriers } = declared.totals;
  const cities = declared.cities.map((c) => [c.city, c.count] as Row);
  if (declared.otherCities > 0) cities.push(["Otras localidades", declared.otherCities]);
  return (
    <article className="report wrap">
      <header>
        <h1>Voyya en {LAUNCH_CITY}</h1>
        <p className="lead">
          Informe para {label}, al {longDate.format(new Date(generatedAt))}.
        </p>
        <button className="button quiet no-print" type="button" onClick={() => window.print()}>
          Imprimir o guardar en PDF
        </button>
      </header>

      {plan && <InvestmentPlan plan={plan} />}

      <section>
        <h2>Qué dice la gente</h2>
        <p className="report-key">
          Se anotaron {plural(customers, "persona", "personas")}, {plural(merchants, "comercio", "comercios")} y{" "}
          {plural(couriers, "repartidor", "repartidores")}.
        </p>
        <p className="small">Son respuestas a nuestros formularios: muestran interés, no son pedidos ni contratos. Cada persona cuenta una sola vez.</p>
        <div className="report-grid">
          <Weeks title="Anotados por semana" rows={declared.weeks.map((w) => [w.week, w.CUSTOMER + w.MERCHANT + w.COURIER])} unit={["anotado", "anotados"]} wide />
          <Bars
            title="¿Pedirían por Voyya?"
            rows={(["YES", "MAYBE", "NO"] as const).map((k) => [WOULD_USE_LABELS[k], declared.wouldUse[k]])}
            of={customers}
          />
          <Bars title="Qué pedirían" note="Cada persona pudo elegir varias opciones." rows={declared.categories.map((c) => [INTEREST_CATEGORY_LABELS[c.category], c.count])} of={customers} />
          <Bars title="De dónde son" rows={cities} of={customers + merchants + couriers} />
          <Bars title="Rubros de los comercios anotados" rows={declared.merchantCategories.map((c) => [INTEREST_CATEGORY_LABELS[c.category], c.count])} of={merchants} />
        </div>
      </section>

      <Survey audience="CUSTOMER" title="Cómo piden los clientes" totals={declared.surveys.CUSTOMER} keys={["orders30d", "problems", "nextOrder", "feeStyle"]} />
      <Survey audience="MERCHANT" title="Cómo venden los comercios" totals={declared.surveys.MERCHANT} keys={["menuPlace", "peakDelivery", "value", "priceStyle"]} />

      <section>
        <h2>Cuánto avanzamos</h2>
        <div className="report-grid">
          <Progress title="Comercios" p={declared.progress.MERCHANT} />
          <Progress title="Repartidores" p={declared.progress.COURIER} />
        </div>
      </section>

      {actual && (
        <section>
          <h2>Qué pasó de verdad</h2>
          <p className="report-key">
            {plural(actual.completedOrders, "pedido completado", "pedidos completados")} desde el {longDate.format(day(actual.since))}.
          </p>
          <div className="report-grid">
            <Weeks title="Pedidos completados por semana" rows={actual.weeks.map((w) => [w.week, w.orders])} unit={["pedido", "pedidos"]} wide />
            <dl className="report-facts">
              <Fact name="Comercios que vendieron" value={number.format(actual.merchants)} />
              <Fact name="Personas que compraron" value={number.format(actual.customers)} />
              <Fact name="Volvieron a comprar" value={actual.customers ? `${Math.round((actual.repeatCustomers / actual.customers) * 100)} %` : "Sin datos"} />
            </dl>
          </div>
        </section>
      )}
    </article>
  );
}

type Row = [label: string, count: number];

function Survey({ audience, title, totals, keys }: { audience: SurveyAudience; title: string; totals: Report["declared"]["surveys"][SurveyAudience]; keys: string[] }) {
  if (!totals) return null;
  const questions = surveyQuestions(audience);
  return (
    <section>
      <h2>{title}</h2>
      <p className="small">
        {plural(totals.total, "respuesta", "respuestas")} al cuestionario. Quien no dejó sus datos puede haber contestado más de una vez.
      </p>
      {totals.lostPerMonthMinor !== null && (
        <p className="report-key">
          A {number.format(totals.merchantsLosing)} de {number.format(totals.total)} se les caen pedidos. La mitad de ellos calcula que deja de vender{" "}
          {formatARSWhole(totals.lostPerMonthMinor).replace(/\s/g, "")} o más por mes.
        </p>
      )}
      <div className="report-grid">
        {keys.map((key) => {
          const q = questions.find((x) => x.key === key);
          const result = totals.questions.find((x) => x.key === key);
          if (q?.type !== "choice" || !result) return null;
          const rows = result.counts.map((c): Row => [q.options[c.option] ?? c.option, c.count]);
          return <Bars key={key} title={q.title ?? q.label} {...(q.max > 1 && { note: "Podían elegir más de una." })} rows={rows} of={result.answered} />;
        })}
      </div>
    </section>
  );
}

function Block({ title, note, wide, children }: { title: string; note?: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "report-block wide" : "report-block"}>
      <h3>{title}</h3>
      {note && <p className="small">{note}</p>}
      {children}
    </div>
  );
}

/** Barras horizontales, con el número y el porcentaje al lado. `of` es el 100 %. */
function Bars({ title, note, rows, of }: { title: string; note?: string; rows: Row[]; of: number }) {
  return (
    <Block title={title} {...(note && { note })}>
      {of === 0 || rows.length === 0 ? (
        <p>Sin respuestas todavía.</p>
      ) : (
        <dl className="bars">
          {rows.map(([name, count]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                {number.format(count)} <span>({Math.round((count / of) * 100)} %)</span>
              </dd>
              <i aria-hidden style={{ width: `${(count / of) * 100}%` }} />
            </div>
          ))}
        </dl>
      )}
    </Block>
  );
}

function Progress({ title, p }: { title: string; p: Report["declared"]["progress"]["MERCHANT"] }) {
  return (
    <Bars
      title={title}
      rows={[
        ["Se anotaron", p.signups],
        ["Los contactamos", p.contacted],
        ["Tuvimos una reunión o demo", p.meeting],
        ["Se sumaron", p.joined],
      ]}
      of={p.signups}
    />
  );
}

function Weeks({ title, rows, unit, wide }: { title: string; rows: Row[]; unit: [one: string, many: string]; wide?: boolean }) {
  const top = Math.max(1, ...rows.map(([, n]) => n));
  return (
    <Block title={title} {...(wide && { wide })}>
      <ol className="weeks">
        {rows.map(([week, n]) => (
          <li key={week} title={`Semana del ${shortDate(week)}: ${plural(n, ...unit)}`}>
            <span className="weeks-value">{n > 0 ? number.format(n) : ""}</span>
            <i aria-hidden style={{ height: `${(n / top) * 120}px` }} />
            <span className="weeks-date">{shortDate(week)}</span>
          </li>
        ))}
      </ol>
    </Block>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}
