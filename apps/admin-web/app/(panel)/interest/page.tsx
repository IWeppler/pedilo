import type { InterestReport } from "@pedilo/api-client";
import {
  AVAILABILITY_LABELS,
  INTEREST_AUDIENCES,
  INTEREST_CATEGORY_LABELS,
  INTEREST_STAGE_LABELS,
  INTEREST_STAGES,
  type InterestAudience,
  type InterestStage,
  localArgentinePhone,
  MERCHANT_DELIVERY_LABELS,
  ORDER_FREQUENCY_LABELS,
  VEHICLE_LABELS,
  WEEKLY_ORDERS_LABELS,
  WOULD_USE_LABELS,
} from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { SITE_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

import { CampaignLink } from "./campaign-link";
import { DeleteSignup } from "./delete-signup";
import { StageSelect } from "./stage-select";
import { SurveyAnswers } from "./survey-answers";

const AUDIENCE_LABEL: Record<InterestAudience, string> = { CUSTOMER: "Clientes", MERCHANT: "Comercios", COURIER: "Repartidores" };

// La página queda síncrona: los datos se leen dentro de <Suspense> (cacheComponents).
export default function InterestPage({ searchParams }: PageProps<"/interest">) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Interest searchParams={searchParams} />
    </Suspense>
  );
}

async function Interest({ searchParams }: { searchParams: PageProps<"/interest">["searchParams"] }) {
  const params = await searchParams;
  const audience = INTEREST_AUDIENCES.find((a) => a === params.audience) ?? "CUSTOMER";
  const stage = INTEREST_STAGES.find((s) => s === params.stage);
  const page = Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1);
  const report = await adminCall((api) => api.GET("/v1/admin/interest", { params: { query: { audience, page, ...(stage && { stage }) } } }));
  const href = (next: { audience?: InterestAudience; stage?: InterestStage | undefined; page?: number }) => {
    const query = new URLSearchParams({ audience: next.audience ?? audience });
    if (next.stage) query.set("stage", next.stage);
    if (next.page && next.page > 1) query.set("page", String(next.page));
    return `/interest?${query}`;
  };
  const pages = Math.max(1, Math.ceil(report.total / report.pageSize));

  return (
    <>
      <PageHeader
        title="Interesados"
        description="Lo que la gente dijo en los formularios de la web. Es interés declarado: no son pedidos ni altas."
      />
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <Link href="/interest/surveys" className="underline underline-offset-4">
          Resultados de los cuestionarios
        </Link>
        <Link href="/interest/sponsors" className="underline underline-offset-4">
          Informe para patrocinadores
        </Link>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Weeks weeks={report.weeks} />
        <Card>
          <CardHeader>
            <CardTitle>Link para una campaña</CardTitle>
          </CardHeader>
          <CardContent>
            <CampaignLink siteUrl={SITE_URL} />
          </CardContent>
        </Card>
        <Tally
          title="¿Pedirían por Voyya?"
          rows={(["YES", "MAYBE", "NO"] as const).map((k) => [WOULD_USE_LABELS[k], report.wouldUse[k]])}
          total={report.totals.CUSTOMER}
        />
        <Tally title="Qué pedirían" rows={report.categories.map((c) => [INTEREST_CATEGORY_LABELS[c.category], c.count])} total={report.totals.CUSTOMER} />
        <Tally title="Localidades" rows={report.cities.map((c) => [c.city, c.count])} total={sum(report.totals)} />
        <Campaigns sources={report.sources} />
      </div>

      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Tipo de formulario">
        {INTEREST_AUDIENCES.map((a) => (
          <Link
            key={a}
            href={href({ audience: a })}
            aria-current={a === audience ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium transition-colors",
              a === audience ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {AUDIENCE_LABEL[a]} ({report.totals[a]})
          </Link>
        ))}
      </nav>

      <nav className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label="Etapa">
        {[undefined, ...INTEREST_STAGES].map((s) => (
          <Link
            key={s ?? "ALL"}
            href={href({ stage: s })}
            aria-current={s === stage ? "page" : undefined}
            className={cn("py-1 underline-offset-4 hover:underline", s === stage ? "font-semibold underline" : "text-muted-foreground")}
          >
            {s ? INTEREST_STAGE_LABELS[s] : "Todas las etapas"} ({s ? report.stages[audience][s] : report.totals[audience]})
          </Link>
        ))}
      </nav>

      {report.items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {stage ? "No hay nadie en esta etapa." : "Todavía nadie completó este formulario."}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {report.items.map((item) => {
            const business = "businessName" in item.answers ? item.answers.businessName : null;
            const who = item.name ?? business ?? localPhoneOrEmail(item);
            return (
            <li key={item.id} className="flex flex-wrap items-start gap-x-6 gap-y-2 p-4 text-sm">
              <div className="grid min-w-0 flex-1 basis-64 gap-1">
                <p className="font-medium break-words">
                  {who}
                  {item.name && business && `, de ${business}`}
                </p>
                <p className="text-muted-foreground">{describe(item.answers)}</p>
                <p className="text-muted-foreground">
                  {item.city && `${item.city}, `}
                  {formatDateTime(item.createdAt)}
                  {item.promoOptIn ? ". Acepta novedades y promociones" : ""}
                </p>
                {item.survey && item.audience !== "COURIER" && <SurveyAnswers audience={item.audience} answers={item.survey} />}
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <StageSelect id={item.id} name={who} stage={item.stage} />
                {item.phone ? (
                  <a className="underline underline-offset-4" href={`https://wa.me/${item.phone.slice(1)}`} target="_blank" rel="noreferrer">
                    {localArgentinePhone(item.phone)}
                  </a>
                ) : (
                  <a className="break-all underline underline-offset-4" href={`mailto:${item.email}`}>
                    {item.email}
                  </a>
                )}
                <DeleteSignup id={item.id} name={who} />
              </div>
            </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <nav className="flex items-center gap-4 text-sm" aria-label="Páginas">
          {page > 1 && <Link className="underline underline-offset-4" href={href({ stage, page: page - 1 })}>Anterior</Link>}
          <span className="text-muted-foreground">
            Página {page} de {pages}
          </span>
          {page < pages && <Link className="underline underline-offset-4" href={href({ stage, page: page + 1 })}>Siguiente</Link>}
        </nav>
      )}
    </>
  );
}

const localPhoneOrEmail = (item: InterestReport["items"][number]) => (item.phone ? localArgentinePhone(item.phone) : (item.email ?? ""));

const sum = (totals: Record<InterestAudience, number>) => totals.CUSTOMER + totals.MERCHANT + totals.COURIER;

function describe(a: InterestReport["items"][number]["answers"]): string {
  if ("wouldUse" in a) {
    const wants = a.categories.map((c) => INTEREST_CATEGORY_LABELS[c]).join(", ");
    return `¿Pediría? ${WOULD_USE_LABELS[a.wouldUse]}. Hoy pide: ${ORDER_FREQUENCY_LABELS[a.orderFrequency].toLowerCase()}.${wants ? ` Le interesa: ${wants}.` : ""}`;
  }
  if ("businessName" in a) {
    return `${INTEREST_CATEGORY_LABELS[a.category]}. ¿Hace envíos? ${MERCHANT_DELIVERY_LABELS[a.delivery]}. Pedidos por semana: ${WEEKLY_ORDERS_LABELS[a.weeklyOrders].toLowerCase()}.`;
  }
  return `${VEHICLE_LABELS[a.vehicle]}. Puede: ${a.availability.map((v) => AVAILABILITY_LABELS[v].toLowerCase()).join(", ")}.`;
}

const shortDate = (iso: string) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`;

function Weeks({ weeks }: { weeks: InterestReport["weeks"] }) {
  const rows = weeks.map((w) => ({ ...w, total: sum(w) }));
  const top = Math.max(1, ...rows.map((w) => w.total));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Anotados por semana</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="grid grid-cols-12 items-end gap-1 text-center text-xs tabular-nums">
          {rows.map((w) => (
            <li
              key={w.week}
              className="grid justify-items-center gap-1"
              title={`Semana del ${shortDate(w.week)}: ${w.CUSTOMER} clientes, ${w.MERCHANT} comercios, ${w.COURIER} repartidores`}
            >
              <span className="font-medium">{w.total || ""}</span>
              <span aria-hidden className="w-full max-w-6 rounded-t-sm bg-primary" style={{ height: (w.total / top) * 80 }} />
              {/* En el celular no entran las doce fechas: se muestra una de cada dos. */}
              <span className="w-full border-t pt-1 text-[0.6875rem] whitespace-nowrap text-muted-foreground max-sm:in-[li:nth-child(odd)]:text-transparent">
                {shortDate(w.week)}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function Campaigns({ sources }: { sources: InterestReport["sources"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>De dónde vinieron</CardTitle>
      </CardHeader>
      <CardContent>
        {sources.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin respuestas todavía.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pb-2 text-left font-normal">Campaña</th>
                <th className="pb-2 text-right font-normal">Anotados</th>
                <th className="pb-2 text-right font-normal">Sumados</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {sources.slice(0, 12).map((s) => (
                <tr key={s.source ?? ""}>
                  <td className="py-1 break-all">{s.source ?? "Sin origen"}</td>
                  <td className="py-1 text-right">{s.count}</td>
                  <td className="py-1 text-right">{s.joined}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

function Tally({ title, rows, total }: { title: string; rows: [label: string, count: number][]; total: number }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {total === 0 || rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin respuestas todavía.</p>
        ) : (
          <dl className="grid gap-2 text-sm">
            {rows.slice(0, 8).map(([label, n]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="min-w-0 truncate">{label}</dt>
                <dd className="tabular-nums">
                  {n} <span className="text-muted-foreground">({Math.round((n / total) * 100)}%)</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
