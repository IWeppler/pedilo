import type { InterestResults } from "@pedilo/api-client";
import { formatARSWhole, INTEREST_AUDIENCES, type InterestAudience, RESULT_QUESTIONS, type SurveyAudience, surveyQuestions } from "@pedilo/domain";
import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { AUDIENCE_LABEL } from "@/lib/audiences";
import { cn } from "@/lib/utils";

import { AnswerBars } from "./answer-bars";

/** Lo que contestaron en la web, una pregunta por gráfico. `href`: la misma etapa con otro público. */
export async function SurveyResults({ audience, href }: { audience: InterestAudience; href: (audience: InterestAudience) => string }) {
  const results = await adminCall((api) => api.GET("/v1/admin/interest/results"));
  const { total, questions, comments, merchantsLosing, lostPerMonthMinor } = results[audience];
  return (
    <div className="grid gap-6">
      <nav className="grid grid-cols-3 gap-2 sm:gap-4" aria-label="Quiénes contestaron">
        {INTEREST_AUDIENCES.map((a) => (
          <Link
            key={a}
            href={href(a)}
            scroll={false}
            aria-current={a === audience ? "page" : undefined}
            className={cn(
              "grid gap-1 rounded-xl border p-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 sm:p-4",
              a === audience ? "border-foreground ring-1 ring-foreground" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <span className="truncate text-xs sm:text-sm">{AUDIENCE_LABEL[a]}</span>
            <span className="text-2xl font-semibold text-foreground sm:text-3xl">{results[a].total}</span>
          </Link>
        ))}
      </nav>

      {total === 0 && <p className="rounded-xl border py-12 text-center text-sm text-muted-foreground">Todavía no contestó nadie.</p>}

      {lostPerMonthMinor !== null && (
        <Card>
          <CardContent className="grid gap-1">
            <p className="text-muted-foreground">Lo que un comercio deja de vender por mes</p>
            <p className="text-3xl font-semibold">{formatARSWhole(lostPerMonthMinor)}</p>
            <p className="text-muted-foreground">
              Es el valor del medio entre {merchantsLosing} {merchantsLosing === 1 ? "comercio que dijo" : "comercios que dijeron"} que se les caen pedidos.
            </p>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {RESULT_QUESTIONS[audience].map((q) => {
          const result = questions.find((r) => r.key === q.key);
          if (!result?.answered) return null;
          return (
            <Card key={q.key}>
              <CardHeader>
                <CardTitle>
                  <h3>{q.title}</h3>
                </CardTitle>
                <CardDescription>
                  {result.answered} {result.answered === 1 ? "respuesta" : "respuestas"}
                  {q.multiple && ". Podían elegir más de una"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <AnswerBars question={q} result={result} />
              </CardContent>
            </Card>
          );
        })}
      </div>

      {audience !== "COURIER" && comments.length > 0 && <Comments audience={audience} comments={comments} />}
    </div>
  );
}

const SHOWN = 5;

/** Lo que escribieron, sin decir quién. */
function Comments({ audience, comments }: { audience: SurveyAudience; comments: InterestResults["CUSTOMER"]["comments"] }) {
  const questions = surveyQuestions(audience);
  return (
    <section className="grid gap-4">
      <h3 className="text-base font-medium">Lo que escribieron</h3>
      <div className="grid gap-4 md:grid-cols-2">
        {comments.map(({ question, texts }) => {
          const q = questions.find((x) => x.key === question);
          return (
            <Card key={question}>
              <CardHeader>
                <CardTitle>
                  <h4>{q?.title ?? q?.label}</h4>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Texts texts={texts.slice(0, SHOWN)} />
                {texts.length > SHOWN && (
                  <details>
                    <summary className="w-fit cursor-pointer py-2 underline underline-offset-4">Ver {texts.length - SHOWN} más</summary>
                    <Texts texts={texts.slice(SHOWN)} />
                  </details>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

function Texts({ texts }: { texts: string[] }) {
  return (
    <ul className="divide-y">
      {texts.map((text, i) => (
        <li key={i} className="py-2 break-words whitespace-pre-line">
          {text}
        </li>
      ))}
    </ul>
  );
}
