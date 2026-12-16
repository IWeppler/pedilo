import type { InterestReport } from "@pedilo/api-client";
import {
  AVAILABILITY_LABELS,
  INTEREST_AUDIENCES,
  INTEREST_CATEGORY_LABELS,
  type InterestAudience,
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
import { cn } from "@/lib/utils";

import { DeleteSignup } from "./delete-signup";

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
  const page = Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1);
  const report = await adminCall((api) => api.GET("/v1/admin/interest", { params: { query: { audience, page } } }));
  const pages = Math.max(1, Math.ceil(report.total / report.pageSize));

  return (
    <>
      <PageHeader
        title="Interesados"
        description="Lo que la gente dijo en los formularios de la web. Es interés declarado: no son pedidos ni altas."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Tally
          title="¿Pedirían por Voyya?"
          rows={(["YES", "MAYBE", "NO"] as const).map((k) => [WOULD_USE_LABELS[k], report.wouldUse[k]])}
          total={report.totals.CUSTOMER}
        />
        <Tally title="Qué pedirían" rows={report.categories.map((c) => [INTEREST_CATEGORY_LABELS[c.category], c.count])} total={report.totals.CUSTOMER} />
        <Tally title="Localidades" rows={report.cities.map((c) => [c.city, c.count])} total={sum(report.totals)} />
        <Tally title="De dónde vinieron" rows={report.sources.map((s) => [s.source ?? "Sin origen", s.count])} total={sum(report.totals)} />
      </div>

      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Tipo de formulario">
        {INTEREST_AUDIENCES.map((a) => (
          <Link
            key={a}
            href={`/interest?audience=${a}`}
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

      {report.items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Todavía nadie completó este formulario.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {report.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-x-6 gap-y-2 p-4 text-sm">
              <div className="grid min-w-0 flex-1 basis-64 gap-1">
                <p className="font-medium break-words">
                  {item.name}
                  {"businessName" in item.answers && `, de ${item.answers.businessName}`}
                </p>
                <p className="text-muted-foreground">{describe(item.answers)}</p>
                <p className="text-muted-foreground">
                  {item.city}, {formatDateTime(item.createdAt)}
                  {item.promoOptIn ? ". Acepta novedades y promociones" : ""}
                </p>
              </div>
              <div className="flex items-center gap-4">
                {item.phone ? (
                  <a className="underline underline-offset-4" href={`https://wa.me/${item.phone.slice(1)}`} target="_blank" rel="noreferrer">
                    {localArgentinePhone(item.phone)}
                  </a>
                ) : (
                  <a className="break-all underline underline-offset-4" href={`mailto:${item.email}`}>
                    {item.email}
                  </a>
                )}
                <DeleteSignup id={item.id} name={item.name} />
              </div>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <nav className="flex items-center gap-4 text-sm" aria-label="Páginas">
          {page > 1 && <Link className="underline underline-offset-4" href={`/interest?audience=${audience}&page=${page - 1}`}>Anterior</Link>}
          <span className="text-muted-foreground">
            Página {page} de {pages}
          </span>
          {page < pages && <Link className="underline underline-offset-4" href={`/interest?audience=${audience}&page=${page + 1}`}>Siguiente</Link>}
        </nav>
      )}
    </>
  );
}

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
