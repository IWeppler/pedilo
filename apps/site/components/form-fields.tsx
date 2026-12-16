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

export function Field({ name, label, hint, ...input }: { name: string; label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const invalid = name in useContext(Errors);
  const describedBy = [hint && `${name}-hint`, invalid && `${name}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {hint && (
        <p className="hint" id={`${name}-hint`}>
          {hint}
        </p>
      )}
      <input id={name} name={name} aria-invalid={invalid || undefined} aria-describedby={describedBy} {...input} />
      <FieldError name={name} />
    </div>
  );
}

interface ChoicesProps {
  name: string;
  legend: string;
  hint?: string;
  options: Record<string, string>;
  multiple?: boolean;
  /** Si viene, lo elegido lo maneja quien lo usa. */
  picked?: string[];
  onPick?: (value: string) => void;
}

export function Choices({ name, legend, hint, options, multiple, picked, onPick }: ChoicesProps) {
  const invalid = name in useContext(Errors);
  return (
    <fieldset className="field" aria-describedby={invalid ? `${name}-error` : undefined}>
      <legend>{legend}</legend>
      {hint && <p className="hint">{hint}</p>}
      <div className="choices">
        {Object.entries(options).map(([value, label]) => (
          <label key={value}>
            <input type={multiple ? "checkbox" : "radio"} name={name} value={value} {...(picked && { checked: picked.includes(value) })} onChange={onPick && (() => onPick(value))} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <FieldError name={name} />
    </fieldset>
  );
}

export function LongField({ name, label, hint, ...input }: { name: string; label: string; hint?: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const invalid = name in useContext(Errors);
  const describedBy = [hint && `${name}-hint`, invalid && `${name}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {hint && (
        <p className="hint" id={`${name}-hint`}>
          {hint}
        </p>
      )}
      <textarea id={name} name={name} rows={3} aria-invalid={invalid || undefined} aria-describedby={describedBy} {...input} />
      <FieldError name={name} />
    </div>
  );
}
