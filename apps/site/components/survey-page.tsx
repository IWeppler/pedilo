import type { InterestAudience } from "@pedilo/domain";

import { InterestForm } from "./interest-form";
import { SurveyForm } from "./survey-form";

/** Solo el formulario o el cuestionario, para el link de una campaña o un QR: quien llega ya sabe a qué viene. */
export function SurveyPage({ audience, title, text }: { audience: InterestAudience; title: string; text: string }) {
  const opening = (
    <div className="opening">
      <h1>{title}</h1>
      <p>{text}</p>
    </div>
  );
  return audience === "COURIER" ? <InterestForm audience={audience} opening={opening} /> : <SurveyForm audience={audience} opening={opening} />;
}
