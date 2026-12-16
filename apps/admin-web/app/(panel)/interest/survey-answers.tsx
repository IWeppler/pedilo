import type { InterestReport } from "@pedilo/api-client";
import { formatARSWhole, lostPerMonthMinor, type SurveyAudience, surveyQuestions } from "@pedilo/domain";

/** Lo que contestó una persona, para leerlo antes de llamarla o visitarla. */
export function SurveyAnswers({ audience, answers }: { audience: SurveyAudience; answers: NonNullable<InterestReport["items"][number]["survey"]> }) {
  const loss = lostPerMonthMinor(answers.lostOrders, answers.ticketMinor);
  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer py-1 underline underline-offset-4">
        Ver cuestionario{loss ? `: calcula que pierde ${formatARSWhole(loss)} por mes` : ""}
      </summary>
      <dl className="mt-2 grid gap-2">
        {surveyQuestions(audience).map((q) => {
          const value = answers[q.key];
          if (value === undefined) return null;
          const shown =
            q.type === "choice"
              ? [value].flat().map((v) => q.options[String(v)] ?? v).join(", ")
              : q.type === "money"
                ? formatARSWhole(Number(value))
                : String(value);
          return (
            <div key={q.key}>
              <dt className="text-muted-foreground">{q.label}</dt>
              <dd className="break-words">{shown}</dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}
