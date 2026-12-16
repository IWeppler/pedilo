import type { InterestAudience } from "@pedilo/domain";

import { InterestForm } from "./interest-form";

/** Solo el formulario, para el link de una campaña o un QR: quien llega ya sabe a qué viene. */
export function SurveyPage({ audience, title, text }: { audience: InterestAudience; title: string; text: string }) {
  return (
    <section className="form-band survey">
      <div className="wrap">
        <h1>{title}</h1>
        <p className="lead">{text}</p>
        <InterestForm audience={audience} />
      </div>
    </section>
  );
}
