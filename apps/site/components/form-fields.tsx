"use client";

import { createContext, type InputHTMLAttributes, type TextareaHTMLAttributes, useContext } from "react";

import type { FieldErrors } from "@/lib/interest";

export const Errors = createContext<FieldErrors>({});

/** Para bots: una persona no lo ve ni llega con el teclado. */
export function Trap() {
  return (
    <div className="trap" aria-hidden>
      <label>
        No completar
        <input name="trap" tabIndex={-1} autoComplete="off" />
      </label>
    </div>
  );
}

function FieldError({ name }: { name: string }) {
  const message = useContext(Errors)[name];
  if (!message) return null;
  return (
    <p className="error" id={`${name}-error`}>
      {message}
    </p>
  );
}

interface Labelled {
  name: string;
  /** Sin etiqueta propia: la nombra el título de la pantalla. */
  labelledBy?: string | undefined;
  label: string;
  hint?: string | undefined;
}

function useField({ name, hint, labelledBy }: Labelled) {
  const invalid = name in useContext(Errors);
  return {
    "aria-invalid": invalid || undefined,
    "aria-labelledby": labelledBy,
    "aria-describedby": [hint && `${name}-hint`, invalid && `${name}-error`].filter(Boolean).join(" ") || undefined,
  };
}

function Label({ name, label, labelledBy, hint }: Labelled) {
  return (
    <>
      {!labelledBy && <label htmlFor={name}>{label}</label>}
      {hint && (
        <p className="hint" id={`${name}-hint`}>
          {hint}
        </p>
      )}
    </>
  );
}

export function Field({ name, label, labelledBy, hint, ...input }: Labelled & InputHTMLAttributes<HTMLInputElement>) {
  const field = { name, label, labelledBy, hint };
  const aria = useField(field);
  return (
    <div className="field">
      <Label {...field} />
      <input id={name} name={name} {...aria} {...input} />
      <FieldError name={name} />
    </div>
  );
}

export function LongField({ name, label, labelledBy, hint, ...input }: Labelled & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const field = { name, label, labelledBy, hint };
  const aria = useField(field);
  return (
    <div className="field">
      <Label {...field} />
      <textarea id={name} name={name} rows={2} {...aria} {...input} />
      <FieldError name={name} />
    </div>
  );
}

interface ChoicesProps extends Labelled {
  options: Record<string, string>;
  multiple?: boolean;
  /** Si viene, lo elegido lo maneja quien lo usa. */
  picked?: string[];
  onPick?: (value: string) => void;
  /** Al tocarla con el dedo o el mouse. Con las flechas del teclado no: ahí se está recorriendo la lista. */
  onTap?: ((value: string) => void) | undefined;
}

/** Las opciones cortas van en fila, para que todo entre en la pantalla. */
function columns(labels: string[]): number {
  const longest = Math.max(...labels.map((l) => l.length));
  if (labels.length === 3 && longest <= 10) return 3;
  return labels.length >= 4 && longest <= 26 ? 2 : 1;
}

export function Choices({ name, label, labelledBy, hint, options, multiple, picked, onPick, onTap }: ChoicesProps) {
  const aria = useField({ name, label, labelledBy, hint });
  return (
    <fieldset className="field" aria-labelledby={labelledBy} aria-describedby={aria["aria-describedby"]}>
      {!labelledBy && <legend>{label}</legend>}
      {hint && (
        <p className="hint" id={`${name}-hint`}>
          {hint}
        </p>
      )}
      <div className={multiple ? "choices chips" : "choices"} data-columns={multiple ? undefined : columns(Object.values(options))}>
        {Object.entries(options).map(([value, text]) => (
          <label key={value}>
            <input
              type={multiple ? "checkbox" : "radio"}
              name={name}
              value={value}
              {...(picked && { checked: picked.includes(value) })}
              onChange={() => onPick?.(value)}
              onClick={onTap && ((event) => event.detail > 0 && onTap(value))}
            />
            <span>{text}</span>
          </label>
        ))}
      </div>
      <FieldError name={name} />
    </fieldset>
  );
}
