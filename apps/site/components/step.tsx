import Image from "next/image";
import { type ReactNode, type Ref } from "react";

import arrow from "@/images/voyya-flecha.svg";

/** Cuánto se espera al elegir, para que se vea lo elegido antes de pasar a la pregunta siguiente. */
export const ADVANCE_MS = 220;

/** La flecha de Voyya avanza con cada respuesta, como un pedido en camino. */
export function Route({ step, total }: { step: number; total: number }) {
  return (
    <div
      className="route-line"
      role="progressbar"
      aria-label="Avance"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={step}
      aria-valuetext={step < total ? `Paso ${step + 1} de ${total}` : "Terminaste"}
      style={{ "--done": step / total } as React.CSSProperties}
    >
      <Image src={arrow} alt="" width={21} height={22} unoptimized />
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
        <button className="back" type="button" disabled={busy} onClick={onBack}>
          Atrás
        </button>
      )}
      <button className="button" type="submit" disabled={busy}>
        {label}
      </button>
    </div>
  );
}
