import { type CSSProperties, type ReactNode, type Ref } from "react";

/** Cuánto se espera al elegir, para que se vea lo elegido antes de pasar a la pregunta siguiente. */
export const ADVANCE_MS = 220;

/** Un tramo por pregunta: se llenan las contestadas y la actual. `step` igual a `total` es que ya terminó. */
export function Progress({ step, total }: { step: number; total: number }) {
  const current = Math.min(step + 1, total);
  const text = step === total ? "Completo" : `Paso ${current} de ${total}`;
  return (
    <div className="progress">
      <div className="progress-bar" role="progressbar" aria-label="Avance" aria-valuemin={0} aria-valuemax={total} aria-valuenow={current} aria-valuetext={text}>
        {Array.from({ length: total }, (_, i) => (
          <i key={i} data-done={i < current || undefined} style={{ "--at": `${(i / Math.max(1, total - 1)) * 100}%` } as CSSProperties} />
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
