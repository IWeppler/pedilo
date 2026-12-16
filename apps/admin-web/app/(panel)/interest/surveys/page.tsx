import type { SurveyReport } from "@pedilo/api-client";
import { formatARSWhole, localArgentinePhone, type SurveyAudience, surveyQuestions } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

import { SurveyAnswers } from "../survey-answers";

const AUDIENCES: [SurveyAudience, string][] = [
  ["CUSTOMER", "Clientes"],
  ["MERCHANT", "Comercios"],
];
/** Se contestan después de leer qué es Voyya: no miden lo que la gente ya buscaba. */
const AFTER_PITCH = new Set(["nextOrder", "feeStyle", "priceStyle", "nextStep"]);

export default function SurveysPage({ searchParams }: PageProps<"/interest/surveys">) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Surveys searchParams={searchParams} />
    </Suspense>
  );
}

async function Surveys({ searchParams }: { searchParams: PageProps<"/interest/surveys">["searchParams"] }) {
  const audience: SurveyAudience = (await searchParams).audience === "MERCHANT" ? "MERCHANT" : "CUSTOMER";
  const report = await adminCall((api) => api.GET("/v1/admin/surveys", { params: { query: { audience } } }));
  const today = report.questions.filter((q) => !AFTER_PITCH.has(q.key));
  const after = report.questions.filter((q) => AFTER_PITCH.has(q.key));
  return (
    <>
      <PageHeader title="Cuestionarios" description="Cada respuesta enviada. Quien no dejó sus datos puede haber contestado más de una vez." />
      <Link href="/interest" className="w-fit text-sm underline underline-offset-4">
        Volver a interesados
      </Link>
      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Cuestionario">
        {AUDIENCES.map(([a, label]) => (
          <Link
            key={a}
            href={`/interest/surveys?audience=${a}`}
            aria-current={a === audience ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium transition-colors",
              a === audience ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      {report.total === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Todavía nadie contestó este cuestionario.</p>
      ) : (
        <>
          <p className="text-sm">
            {report.total} {report.total === 1 ? "respuesta" : "respuestas"}.
            {report.lostPerMonthMinor !== null &&
              ` A ${report.merchantsLosing} se les caen pedidos. La mitad de ellos calcula que deja de vender ${formatARSWhole(report.lostPerMonthMinor)} o más por mes.`}
            {report.ordersNeeded !== null && ` A la mitad le conviene con ${report.ordersNeeded} pedidos nuevos por mes o menos.`}
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            {today.map((q) => (
              <Question key={q.key} audience={audience} question={q} />
            ))}
          </div>
          <h2 className="text-lg font-semibold">Después de contarles qué es Voyya</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {after.map((q) => (
              <Question key={q.key} audience={audience} question={q} />
            ))}
          </div>
          {report.responses.length > 0 && (
            <>
              <h2 className="text-lg font-semibold">Quiénes contestaron</h2>
              <Respondents audience={audience} responses={report.responses} />
            </>
          )}
          <h2 className="text-lg font-semibold">Lo que escribieron</h2>
          {report.comments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nadie escribió nada todavía.</p>
          ) : (
            <ul className="divide-y rounded-lg border text-sm">
              {report.comments.map((c, i) => (
                <li key={i} className="grid gap-1 p-4">
                  <p className="text-muted-foreground">{surveyQuestions(audience).find((q) => q.key === c.question)?.label}</p>
                  <p className="break-words whitespace-pre-line">{c.text}</p>
                  <p className="text-muted-foreground">
                    {c.businessName ? `${c.businessName}, ` : ""}
                    {formatDateTime(c.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function Question({ audience, question: { key, answered, counts } }: { audience: SurveyAudience; question: SurveyReport["questions"][number] }) {
  const q = surveyQuestions(audience).find((x) => x.key === key);
  if (q?.type !== "choice") return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{q.title ?? q.label}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {answered} {answered === 1 ? "respuesta" : "respuestas"}
          {q.max > 1 ? ". Podían elegir más de una" : ""}
        </p>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-2 text-sm">
          {counts.map(({ option, count }) => (
            <div key={option} className="flex justify-between gap-4">
              <dt className="min-w-0">{q.options[option]}</dt>
              <dd className="shrink-0 tabular-nums">
                {count} <span className="text-muted-foreground">({answered ? Math.round((count / answered) * 100) : 0}%)</span>
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

/** Uno por uno: el que no dejó su celular solo aparece acá. */
function Respondents({ audience, responses }: { audience: SurveyAudience; responses: SurveyReport["responses"] }) {
  const nextStep = surveyQuestions("MERCHANT").find((q) => q.key === "nextStep");
  return (
    <ul className="divide-y rounded-lg border text-sm">
      {responses.map(({ id, phone, email, answers, createdAt }) => (
        <li key={id} className="grid gap-1 p-4">
          <p className="font-medium break-words">
            {[answers.personName, answers.businessName].filter(Boolean).join(", de ")}
          </p>
          <p className="text-muted-foreground">
            {answers.nextStep && nextStep?.type === "choice" && `Ahora quiere: ${nextStep.options[String(answers.nextStep)]?.toLowerCase()}. `}
            {phone ? (
              <a className="underline underline-offset-4" href={`https://wa.me/${phone.slice(1)}`} target="_blank" rel="noreferrer">
                {localArgentinePhone(phone)}
              </a>
            ) : (
              (email ?? (audience === "MERCHANT" ? "No dejó celular" : "No dejó celular ni email"))
            )}
            , {formatDateTime(createdAt)}
          </p>
          <SurveyAnswers audience={audience} answers={answers} />
        </li>
      ))}
    </ul>
  );
}
