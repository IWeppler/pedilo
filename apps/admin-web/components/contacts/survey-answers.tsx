import type { InterestContact } from "@pedilo/api-client";
import { formatARSWhole, type SurveyAudience, surveyQuestions } from "@pedilo/domain";

interface Props {
  audience: SurveyAudience;
  answers: NonNullable<InterestContact["survey"]>;
}

/** Lo que contestó una persona, para leerlo antes de llamarla o visitarla. */
export function SurveyAnswerList({ audience, answers }: Props) {
  return (
    <dl className="grid gap-3 text-sm">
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
  );
}
