import { type CSSProperties, type ReactNode, type Ref } from "react";

/** Cuánto se espera al elegir, para que se vea lo elegido antes de pasar a la pregunta siguiente. */
export const ADVANCE_MS = 220;

const SEGMENTS = [0, 1, 2, 3];

/** Cuatro tramos que se van llenando. No dice cuántas preguntas faltan: depende de lo que se conteste. */
export function Progress({ step, total }: { step: number; total: number }) {
  const percent = Math.round((step / total) * 100);
  const text = step === 0 ? "Empecemos" : step === total ? "Completo" : `${percent}% completo`;
  return (
    <div className="progress">
      <div className="progress-bar" role="progressbar" aria-label="Avance" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={text}>
        {SEGMENTS.map((i) => (
          <i key={i} style={{ "--fill": Math.min(1, Math.max(0, (step / total) * SEGMENTS.length - i)) } as CSSProperties} />
        ))}
      </div>
      <p aria-hidden>{text}</p>
    </div>
  );
}

export function StepTitle({ id, ref, children }: { id: string; ref?: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <h2 className="step-title" id={id} ref={ref} tabIndex={-1}>
      {children}
    </h2>
  );
}

export function StepActions({ first, label, busy, onBack }: { first: boolean; label: string; busy: boolean; onBack: () => void }) {
  return (
    <div className="step-actions">
      {!first && (
        <button className="button quiet" type="button" disabled={busy} onClick={onBack}>
          Atrás
        </button>
      )}
      <button className="button" type="submit" disabled={busy}>
        {label}
      </button>
    </div>
  );
}
