"use client";

import type { InterestBody } from "@pedilo/api-client";
import {
  AVAILABILITY_LABELS,
  INTEREST_CATEGORY_LABELS,
  type InterestAudience,
  MERCHANT_DELIVERY_LABELS,
  ORDER_FREQUENCY_LABELS,
  VEHICLE_LABELS,
  WEEKLY_ORDERS_LABELS,
  WOULD_USE_LABELS,
} from "@pedilo/domain";
import { createContext, type InputHTMLAttributes, type SubmitEvent, useContext, useEffect, useRef, useState } from "react";

import { LAUNCH_CITY, PRIVACY_URL } from "@/lib/config";
import { type FieldErrors, readForm, sendInterest, visitSource } from "@/lib/interest";

const SUBMIT: Record<InterestAudience, string> = { CUSTOMER: "Avisame", MERCHANT: "Sumar mi comercio", COURIER: "Anotarme" };
const Errors = createContext<FieldErrors>({});

export function InterestForm({ audience }: { audience: InterestAudience }) {
  const done = useRef<HTMLHeadingElement>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [otherCity, setOtherCity] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState<InterestBody | null>(null);

  // Recuerda el origen aunque después pase a otra página de la web.
  useEffect(() => void visitSource(), []);
  useEffect(() => {
    if (sent) done.current?.focus();
  }, [sent]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const result = readForm(audience, new FormData(form), visitSource());
    setFailed(null);
    if ("errors" in result) {
      setErrors(result.errors);
      [...form.querySelectorAll("input")].find((f) => f.name in result.errors)?.focus();
      return;
    }
    setErrors({});
    setSending(true);
    const problem = await sendInterest(result.body);
    setSending(false);
    if (problem) setFailed(problem);
    else setSent(result.body);
  }

  if (sent) {
    return (
      <div className="form sent">
        <h3 ref={done} tabIndex={-1}>
          Listo, {sent.name}
        </h3>
        <p>{thanks(sent)}</p>
      </div>
    );
  }

  return (
    <Errors value={errors}>
      {/* method="post": si alguien envía antes de que cargue la página, los datos no quedan en la dirección. */}
      <form className="form" method="post" noValidate onSubmit={submit} aria-busy={sending}>
        {audience === "CUSTOMER" && (
          <>
            <Choices name="wouldUse" legend="¿Pedirías por Voyya?" options={WOULD_USE_LABELS} />
            <Choices name="categories" legend="¿Qué pedirías?" hint="Podés elegir varias" options={INTEREST_CATEGORY_LABELS} multiple />
            <Choices name="orderFrequency" legend="¿Cada cuánto pedís algo a domicilio?" options={ORDER_FREQUENCY_LABELS} />
          </>
        )}
        {audience === "MERCHANT" && (
          <>
            <Field name="businessName" label="Nombre del comercio" autoComplete="organization" maxLength={80} />
            <Choices name="category" legend="Rubro" options={INTEREST_CATEGORY_LABELS} />
            <Choices name="delivery" legend="¿Hoy hacés envíos?" options={MERCHANT_DELIVERY_LABELS} />
            <Choices name="weeklyOrders" legend="¿Cuántos pedidos a domicilio tenés por semana?" options={WEEKLY_ORDERS_LABELS} />
          </>
        )}
        {audience === "COURIER" && (
          <>
            <Choices name="vehicle" legend="¿Con qué te movés?" options={VEHICLE_LABELS} />
            <Choices name="availability" legend="¿Cuándo podrías repartir?" hint="Podés elegir varios" options={AVAILABILITY_LABELS} multiple />
          </>
        )}

        <Choices
          name="city"
          legend={audience === "MERCHANT" ? "¿Dónde está?" : "¿Dónde vivís?"}
          options={{ [LAUNCH_CITY]: LAUNCH_CITY, OTHER: "Otra localidad" }}
          onPick={(v) => setOtherCity(v === "OTHER")}
        />
        {otherCity && <Field name="otherCity" label="¿Cuál?" autoComplete="address-level2" maxLength={60} />}

        <Field name="name" label="Tu nombre" autoComplete="name" maxLength={80} />
        {audience === "CUSTOMER" ? (
          <Field name="contact" label="Tu celular o email" hint="El celular va con característica, sin 0 ni 15" autoCapitalize="none" maxLength={254} />
        ) : (
          <Field name="contact" label="Tu celular" hint="Con característica, sin 0 ni 15" type="tel" autoComplete="tel" maxLength={30} />
        )}

        {/* Para bots: una persona no lo ve ni llega con el teclado. */}
        <div className="trap" aria-hidden>
          <label>
            No completar
            <input name="trap" tabIndex={-1} autoComplete="off" />
          </label>
        </div>

        <label className="check">
          <input type="checkbox" name="promoOptIn" />
          <span>También quiero recibir novedades y promociones</span>
        </label>

        {failed && (
          <p className="problem" role="alert">
            {failed}
          </p>
        )}
        <button className="button" type="submit" disabled={sending}>
          {sending ? "Enviando…" : SUBMIT[audience]}
        </button>
        <p className="small">
          Usamos tus datos para contactarte por Voyya y para saber cuánto interés hay, sin nombres. Podés pedir que los borremos cuando
          quieras. <a href={PRIVACY_URL}>Política de privacidad</a>
        </p>
        <noscript>
          <p className="problem">Para enviar el formulario, activá JavaScript en tu navegador.</p>
        </noscript>
      </form>
    </Errors>
  );
}

function thanks(body: InterestBody): string {
  const here = body.city === LAUNCH_CITY;
  if (body.audience === "CUSTOMER") {
    if (body.answers.wouldUse === "NO") return "Gracias por responder. Nos sirve para mejorar.";
    return here ? "Te avisamos cuando puedas hacer tu primer pedido." : `Arrancamos por ${LAUNCH_CITY}. Te avisamos si llegamos a ${body.city}.`;
  }
  if (!here) return `Arrancamos por ${LAUNCH_CITY}. Te contactamos si llegamos a ${body.city}.`;
  return body.audience === "MERCHANT"
    ? "Te llamamos para mostrarte el panel y responder tus dudas."
    : "Te escribimos antes de abrir para terminar tu registro.";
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

function Field({ name, label, hint, ...input }: { name: string; label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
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
  onPick?: (value: string) => void;
}

function Choices({ name, legend, hint, options, multiple, onPick }: ChoicesProps) {
  const invalid = name in useContext(Errors);
  return (
    <fieldset className="field" aria-describedby={invalid ? `${name}-error` : undefined}>
      <legend>{legend}</legend>
      {hint && <p className="hint">{hint}</p>}
      <div className="choices">
        {Object.entries(options).map(([value, label]) => (
          <label key={value}>
            <input type={multiple ? "checkbox" : "radio"} name={name} value={value} onChange={onPick && (() => onPick(value))} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <FieldError name={name} />
    </fieldset>
  );
}
