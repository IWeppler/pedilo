import type { InterestResults } from "@pedilo/api-client";
import type { ResultQuestion } from "@pedilo/domain";

/** Con menos respuestas, un porcentaje engaña: uno de uno sería «100 %». */
const MIN_FOR_PERCENT = 5;

/** Barras de una pregunta, de la más elegida a la menos, salvo que las opciones sean una escala. */
export function AnswerBars({ question, result }: { question: ResultQuestion; result: InterestResults["CUSTOMER"]["questions"][number] }) {
  const chosen = result.counts.filter((c) => c.count > 0);
  const rows = question.scale ? chosen : chosen.sort((a, b) => b.count - a.count);
  const name = (option: string) => question.options[option] ?? option;
  const nobody = result.counts.filter((c) => c.count === 0).map((c) => `«${name(c.option)}»`);
  return (
    <div className="grid gap-3">
      <dl className="grid gap-3">
        {rows.map(({ option, count }) => {
          const share = count / result.answered;
          return (
            <div key={option}>
              <dt className="float-left">{name(option)}</dt>
              <dd className="text-right tabular-nums">
                {result.answered >= MIN_FOR_PERCENT && <span className="font-medium">{Math.round(share * 100)}%</span>}
                <span className="inline-block min-w-8 text-muted-foreground">{count}</span>
                <div aria-hidden className="mt-1.5 h-2 rounded-r-sm bg-muted">
                  <div className="h-full rounded-r-sm bg-chart-1" style={{ width: `${share * 100}%` }} />
                </div>
              </dd>
            </div>
          );
        })}
      </dl>
      {nobody.length > 0 && <p className="text-muted-foreground">Nadie eligió {new Intl.ListFormat("es-AR", { type: "disjunction" }).format(nobody)}.</p>}
    </div>
  );
}
