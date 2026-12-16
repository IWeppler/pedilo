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
import { type ComponentType, type ReactNode, type SubmitEvent, useEffect, useRef, useState } from "react";

import { LAUNCH_CITY, PRIVACY_URL } from "@/lib/config";
import { type FieldErrors, readForm, sendInterest, visitSource } from "@/lib/interest";

import { Choices, Errors, Field, Trap } from "./form-fields";
import { ADVANCE_MS, Progress, StepActions, StepTitle } from "./step";

const SUBMIT: Record<InterestAudience, string> = { CUSTOMER: "Avisame", MERCHANT: "Sumar mi comercio", COURIER: "Anotarme" };

interface FieldsProps {
  labelledBy: string;
  onTap: (value: string) => void;
}
interface Step {
  title: string;
  /** Los datos que se piden ahí: se revisan antes de seguir. */
  names: string[];
  Fields: ComponentType<FieldsProps>;
}

const choice = (name: string, label: string, options: Record<string, string>): Step => ({
  title: label,
  names: [name],
  Fields: function One(props) {
    return <Choices name={name} label={label} options={options} {...props} />;
  },
});
const several = (name: string, label: string, options: Record<string, string>): Step => ({
  title: label,
  names: [name],
  Fields: function Several({ labelledBy }) {
    return <Choices name={name} label={label} labelledBy={labelledBy} hint="Podés elegir todas las que quieras" options={options} multiple />;
  },
});

function City({ labelledBy, onTap }: FieldsProps) {
  const [other, setOther] = useState(false);
  return (
    <>
      <Choices
        name="city"
        label="Localidad"
        labelledBy={labelledBy}
        options={{ [LAUNCH_CITY]: LAUNCH_CITY, OTHER: "Otra localidad" }}
        onPick={(v) => setOther(v === "OTHER")}
        onTap={(v) => v !== "OTHER" && onTap(v)}
      />
      {other && <Field name="otherCity" label="¿Cuál?" autoComplete="address-level2" maxLength={60} />}
    </>
  );
}

/** `byPhone`: a un comercio o un repartidor se lo llama. */
function Contact({ byPhone }: { byPhone: boolean }) {
  return (
    <>
      <Field name="name" label="Tu nombre" autoComplete="name" maxLength={80} />
      {byPhone ? (
        <Field name="contact" label="Tu celular" hint="Con característica, sin 0 ni 15" type="tel" autoComplete="tel" maxLength={30} />
      ) : (
        <Field name="contact" label="Tu celular o email" hint="El celular va con característica, sin 0 ni 15" autoCapitalize="none" maxLength={254} />
      )}
      <label className="check">
        <input type="checkbox" name="promoOptIn" />
        <span>También quiero novedades y promociones</span>
      </label>
      <p className="small">
        Tus datos son solo para contactarte por Voyya. Podés pedir que los borremos. <a href={PRIVACY_URL}>Política de privacidad</a>
      </p>
    </>
  );
}

const city = (title: string): Step => ({ title, names: ["city", "otherCity"], Fields: City });
const contact = (title: string, byPhone: boolean): Step => ({ title, names: ["name", "contact"], Fields: () => <Contact byPhone={byPhone} /> });

const STEPS: Record<InterestAudience, Step[]> = {
  CUSTOMER: [
    choice("wouldUse", "¿Pedirías por Voyya?", WOULD_USE_LABELS),
    several("categories", "¿Qué pedirías?", INTEREST_CATEGORY_LABELS),
    choice("orderFrequency", "¿Cada cuánto pedís algo a domicilio?", ORDER_FREQUENCY_LABELS),
    city("¿Dónde vivís?"),
    contact("¿A dónde te avisamos?", false),
  ],
  MERCHANT: [
    {
      title: "¿Cómo se llama tu comercio?",
      names: ["businessName"],
      Fields: ({ labelledBy }) => <Field name="businessName" label="Nombre del comercio" labelledBy={labelledBy} autoComplete="organization" maxLength={80} />,
    },
    choice("category", "¿Qué vendés?", INTEREST_CATEGORY_LABELS),
    choice("delivery", "¿Hoy hacés envíos?", MERCHANT_DELIVERY_LABELS),
    choice("weeklyOrders", "¿Cuántos pedidos a domicilio tenés por semana?", WEEKLY_ORDERS_LABELS),
    city("¿Dónde está?"),
    contact("¿Cómo te contactamos?", true),
  ],
  COURIER: [
    choice("vehicle", "¿Con qué te movés?", VEHICLE_LABELS),
    several("availability", "¿Cuándo podrías repartir?", AVAILABILITY_LABELS),
    city("¿Dónde vivís?"),
    contact("¿Cómo te contactamos?", true),
  ],
};

/** `opening`: el título de la página, si el formulario va solo. */
export function InterestForm({ audience, opening }: { audience: InterestAudience; opening?: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  const done = useRef<HTMLHeadingElement>(null);
  const advance = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState<InterestBody | null>(null);

  // Recuerda el origen aunque después pase a otra página de la web.
  useEffect(() => void visitSource(), []);
  useEffect(() => {
    if (sent) done.current?.focus();
  }, [sent]);

  const steps = STEPS[audience];
  const last = step === steps.length - 1;

  function goTo(next: number) {
    clearTimeout(advance.current);
    setErrors({});
    setFailed(null);
    setStep(next);
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(".step-body:not([hidden]) .step-title")?.focus({ preventScroll: true }));
  }
  function tap() {
    clearTimeout(advance.current);
    advance.current = setTimeout(() => goTo(step + 1), ADVANCE_MS);
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const result = readForm(audience, new FormData(event.currentTarget), visitSource());
    const missing = "errors" in result ? Object.fromEntries(Object.entries(result.errors).filter(([name]) => steps[step]!.names.includes(name))) : {};
    setFailed(null);
    setErrors(missing);
    if (Object.keys(missing).length > 0) {
      [...event.currentTarget.querySelectorAll("input")].find((f) => f.name in missing)?.focus();
      return;
    }
    if (!last) return goTo(step + 1);
    if ("errors" in result) return goTo(steps.findIndex((s) => s.names.some((name) => name in result.errors)));
    setSending(true);
    const problem = await sendInterest(result.body);
    setSending(false);
    if (problem) setFailed(problem);
    else setSent(result.body);
  }

  if (sent) {
    return (
      <div className="steps">
        <Progress step={1} total={1} />
        <div className="step-body sent">
          <StepTitle id="listo" ref={done}>
            Listo, {sent.name}
          </StepTitle>
          <p>{thanks(sent)}</p>
        </div>
      </div>
    );
  }

  return (
    <Errors value={errors}>
      {/* method="post": si alguien envía antes de que cargue la página, los datos no quedan en la dirección. */}
      <form ref={form} className="steps" method="post" noValidate onSubmit={submit} aria-busy={sending}>
        <Progress step={step} total={steps.length} />
        {steps.map(({ title, Fields }, i) => (
          // Los pasos que no se ven siguen en el formulario, con lo que ya se contestó.
          <div className="step-body" key={title} hidden={i !== step}>
            {i === 0 && opening}
            <StepTitle id={`paso-${i}`}>{title}</StepTitle>
            <Fields labelledBy={`paso-${i}`} onTap={tap} />
            {i === step && failed && (
              <p className="problem" role="alert">
                {failed}
              </p>
            )}
          </div>
        ))}
        <Trap />
        <StepActions first={step === 0} busy={sending} label={sending ? "Enviando…" : last ? SUBMIT[audience] : "Siguiente"} onBack={() => goTo(step - 1)} />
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
