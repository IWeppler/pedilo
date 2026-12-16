import type { InterestAudience } from "@pedilo/domain";

import { InterestForm } from "./interest-form";
import { Shelf } from "./shelf";

interface Props {
  audience: InterestAudience;
  title: string;
  lead: string;
  cta: string;
  factsTitle: string;
  facts: [title: string, body: string][];
  formTitle: string;
  formText: string;
}

/** Página para comercios o repartidores: qué ofrece Voyya y el formulario. */
export function AudiencePage({ audience, title, lead, cta, factsTitle, facts, formTitle, formText }: Props) {
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <h1>{title}</h1>
          <p className="lead">{lead}</p>
          <a className="button" href="#anotarme">
            {cta}
          </a>
        </div>
        <Shelf />
      </section>

      <section className="wrap section">
        <h2>{factsTitle}</h2>
        <dl className="facts">
          {facts.map(([name, body]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="form-band" id="anotarme">
        <div className="wrap form-grid">
          <div>
            <h2>{formTitle}</h2>
            <p>{formText}</p>
          </div>
          <InterestForm audience={audience} />
        </div>
      </section>
    </>
  );
}
