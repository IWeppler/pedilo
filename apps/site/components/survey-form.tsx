"use client";

import type { SurveyBody } from "@pedilo/api-client";
import {
  formatARSWhole,
  lostPerMonthMinor,
  parseContact,
  type SurveyAnswers,
  type SurveyAudience,
  surveyError,
  type SurveyQuestion,
  surveyScreens,
} from "@pedilo/domain";
import { type SubmitEvent, useEffect, useRef, useState } from "react";

import { LAUNCH_CITY, PRIVACY_URL } from "@/lib/config";
import { type FieldErrors, sendSurvey, visitSource } from "@/lib/interest";

import { Choices, Errors, Field, LongField, Trap } from "./form-fields";

type Contact = NonNullable<SurveyBody["contact"]>;
const EMPTY_CONTACT = { name: "", contact: "", city: "", otherCity: "", promoOptIn: false };

/** Lo contestado se guarda mientras dure la visita: volver atrás en el celular no borra nada. El contacto no se guarda. */
const storageKey = (audience: SurveyAudience) => `voyya-cuestionario-${audience}`;
interface Draft {
  step: number;
  answers: SurveyAnswers;
  numbers: Record<string, string>;
}
const EMPTY: Draft = { step: 0, answers: {}, numbers: {} };

function readDraft(audience: SurveyAudience): Draft | null {
  try {
    const saved = window.sessionStorage.getItem(storageKey(audience));
    return saved ? { ...EMPTY, ...(JSON.parse(saved) as Partial<Draft>) } : null;
  } catch {
    return null;
  }
}
function writeDraft(audience: SurveyAudience, draft: Draft | null) {
  try {
    if (draft) window.sessionStorage.setItem(storageKey(audience), JSON.stringify(draft));
    else window.sessionStorage.removeItem(storageKey(audience));
  } catch {
    // Navegador con el almacenamiento bloqueado.
  }
}

/** «$ 12.000» → 12000. Lo que no es un número entero queda como NaN y se marca al avanzar. */
function parseWhole(text: string): number | undefined {
  const digits = text.replace(/[\s$.]/g, "");
  if (!digits) return undefined;
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

export function SurveyForm({ audience }: { audience: SurveyAudience }) {
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [contact, setContact] = useState(EMPTY_CONTACT);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState<{ name: string | null; here: boolean } | null>(null);

  const { answers, numbers } = draft;
  const screens = surveyScreens(audience, answers);
  const step = Math.min(draft.step, screens.length - 1);
  const screen = screens[step]!;
  const last = step === screens.length - 1;
  const loss = lostPerMonthMinor(answers.lostOrders, answers.ticketMinor);
  const needsContact = audience === "MERCHANT" && answers.nextStep !== undefined && answers.nextStep !== "NOTHING";
  const showContact = last && (audience === "CUSTOMER" || needsContact);

  useEffect(() => {
    visitSource();
    const saved = readDraft(audience);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage no existe en el servidor
    if (saved) setDraft(saved);
  }, [audience]);
  useEffect(() => {
    if (sent) title.current?.focus();
  }, [sent]);

  /** Al corregir un dato, su aviso se va. */
  const clearError = (key: string) => setErrors((all) => (key in all ? Object.fromEntries(Object.entries(all).filter(([k]) => k !== key)) : all));

  function change(next: Draft) {
    setDraft(next);
    writeDraft(audience, next);
  }
  const answer = (key: string, value: SurveyAnswers[string]) => {
    clearError(key);
    change({ ...draft, step, answers: { ...answers, [key]: value } });
  };

  function goTo(next: number) {
    change({ ...draft, step: next });
    setErrors({});
    setFailed(null);
    // Quien usa lector de pantalla o teclado sigue desde el título nuevo.
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: "start" });
    });
  }

  function contactErrors(): FieldErrors {
    const found: FieldErrors = {};
    if (!showContact || (!needsContact && !contact.contact.trim())) return found;
    const parsed = parseContact(contact.contact);
    if (contact.name.trim().length < 2) found.name = "Escribí tu nombre.";
    if (needsContact ? !parsed?.phone : !parsed) {
      found.contact = needsContact
        ? "Escribí el celular con característica, sin 0 ni 15. Por ejemplo: 3491 555123."
        : "Escribí un celular con característica, sin 0 ni 15, o un email.";
    }
    if (!contact.city) found.city = "Elegí una opción.";
    else if (contact.city === "OTHER" && contact.otherCity.trim().length < 2) found.otherCity = "Escribí el nombre de la localidad.";
    return found;
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const found: FieldErrors = contactErrors();
    for (const q of screen.questions) {
      const error = surveyError(q, answers[q.key]);
      if (error) found[q.key] = error;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      const fields = form.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
      [...(fields ?? [])].find((f) => f.name in found)?.focus();
      return;
    }
    if (!last) return goTo(step + 1);

    const city = contact.city === "OTHER" ? contact.otherCity.trim() : contact.city;
    const person: Contact | null =
      showContact && contact.contact.trim() ? { name: contact.name.trim(), contact: contact.contact.trim(), city, promoOptIn: contact.promoOptIn } : null;
    const trap = String(new FormData(event.currentTarget).get("trap") ?? "");
    // Sin las respuestas vacías, que no viajan en JSON.
    const given = Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== undefined)) as SurveyBody["answers"];
    setFailed(null);
    setSending(true);
    const problem = await sendSurvey({ audience, answers: given, contact: person, source: visitSource(), ...(trap && { trap }) });
    setSending(false);
    if (problem) return setFailed(problem);
    writeDraft(audience, null);
    setSent({ name: person?.name ?? null, here: city === LAUNCH_CITY });
  }

  if (sent) {
    return (
      <div className="form sent">
        <h2 className="step-title" ref={title} tabIndex={-1}>
          {sent.name ? `Listo, ${sent.name}` : "Gracias por contestar"}
        </h2>
        <p>{thanks(audience, sent)}</p>
      </div>
    );
  }

  const set = (next: Partial<typeof EMPTY_CONTACT>) => {
    Object.keys(next).forEach(clearError);
    setContact({ ...contact, ...next });
  };
  return (
    <Errors value={errors}>
      {/* method="post": si alguien envía antes de que cargue la página, los datos no quedan en la dirección. */}
      <form ref={form} className="form" method="post" noValidate onSubmit={submit} aria-busy={sending}>
        <div className="steps">
          <p className="small" id="paso">
            Paso {step + 1} de {screens.length}
          </p>
          <progress value={step + 1} max={screens.length} aria-labelledby="paso" />
        </div>
        <h2 className="step-title" ref={title} tabIndex={-1}>
          {screen.title}
        </h2>
        {screen.intro && (
          <div className="step-intro">
            {screen.intro.map((text) => (
              <p key={text}>{text}</p>
            ))}
          </div>
        )}
        {screen.questions.map((q) => (
          <Question
            key={q.key}
            question={q}
            value={answers[q.key]}
            typed={numbers[q.key]}
            onAnswer={(value) => answer(q.key, value)}
            onType={(text, value) => {
              clearError(q.key);
              change({ step, answers: { ...answers, [q.key]: value }, numbers: { ...numbers, [q.key]: text } });
            }}
          />
        ))}
        {screen.id === "lost" && (
          <div role="status">
            {loss && (
              <p className="loss">
                Según lo que nos contaste, dejás de vender unos <strong>{formatARSWhole(loss).replace(/\s/g, "")} por mes</strong>
              </p>
            )}
          </div>
        )}

        {showContact && (
          <>
            {!needsContact && (
              <div>
                <h3>¿Te avisamos cuando abra?</h3>
                <p className="hint">Es opcional. Si preferís no dejar tus datos, enviá igual.</p>
              </div>
            )}
            <Field name="name" label="Tu nombre" autoComplete="name" maxLength={80} value={contact.name} onChange={(e) => set({ name: e.target.value })} />
            {needsContact ? (
              <Field name="contact" label="Tu celular" hint="Con característica, sin 0 ni 15" type="tel" autoComplete="tel" maxLength={30} value={contact.contact} onChange={(e) => set({ contact: e.target.value })} />
            ) : (
              <Field name="contact" label="Tu celular o email" hint="El celular va con característica, sin 0 ni 15" autoCapitalize="none" maxLength={254} value={contact.contact} onChange={(e) => set({ contact: e.target.value })} />
            )}
            <Choices
              name="city"
              legend={needsContact ? "¿Dónde está el comercio?" : "¿Dónde vivís?"}
              options={{ [LAUNCH_CITY]: LAUNCH_CITY, OTHER: "Otra localidad" }}
              picked={[contact.city]}
              onPick={(city) => set({ city })}
            />
            {contact.city === "OTHER" && (
              <Field name="otherCity" label="¿Cuál?" autoComplete="address-level2" maxLength={60} value={contact.otherCity} onChange={(e) => set({ otherCity: e.target.value })} />
            )}
            <label className="check">
              <input type="checkbox" name="promoOptIn" checked={contact.promoOptIn} onChange={(e) => set({ promoOptIn: e.target.checked })} />
              <span>También quiero recibir novedades y promociones</span>
            </label>
          </>
        )}
        <Trap />

        {failed && (
          <p className="problem" role="alert">
            {failed}
          </p>
        )}
        <div className="step-actions">
          {step > 0 && (
            <button className="button quiet" type="button" disabled={sending} onClick={() => goTo(step - 1)}>
              Atrás
            </button>
          )}
          <button className="button" type="submit" disabled={sending}>
            {sending ? "Enviando…" : last ? "Enviar" : "Siguiente"}
          </button>
        </div>
        {last && (
          <p className="small">
            Usamos las respuestas para saber cuánto interés hay, sin nombres, y tus datos solo para contactarte por Voyya. Podés pedir que los
            borremos cuando quieras. <a href={PRIVACY_URL}>Política de privacidad</a>
          </p>
        )}
        <noscript>
          <p className="problem">Para contestar, activá JavaScript en tu navegador.</p>
        </noscript>
      </form>
    </Errors>
  );
}

interface QuestionProps {
  question: SurveyQuestion;
  value: SurveyAnswers[string];
  /** El número tal como lo escribió. */
  typed: string | undefined;
  onAnswer: (value: SurveyAnswers[string]) => void;
  onType: (text: string, value: number | undefined) => void;
}

function Question({ question: q, value, typed, onAnswer, onType }: QuestionProps) {
  const label = q.optional ? `${q.label} (opcional)` : q.label;
  const hint = q.hint && { hint: q.hint };
  if (q.type === "choice") {
    const picked = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
    const toggle = (option: string) => {
      if (q.max === 1) return onAnswer(option);
      if (picked.includes(option)) return onAnswer(picked.filter((p) => p !== option));
      // «Nada de esto» va sola: elegirla saca las otras, y al revés.
      onAnswer(option === "NONE" ? [option] : [...picked.filter((p) => p !== "NONE"), option]);
    };
    return <Choices name={q.key} legend={label} {...hint} options={q.options} multiple={q.max > 1} picked={picked} onPick={toggle} />;
  }
  if (q.type === "text") {
    const props = { name: q.key, label, maxLength: q.max, value: typeof value === "string" ? value : "", ...hint };
    return q.max > 80 ? <LongField {...props} onChange={(e) => onAnswer(e.target.value)} /> : <Field {...props} onChange={(e) => onAnswer(e.target.value)} />;
  }
  return (
    <Field
      name={q.key}
      label={label}
      {...hint}
      inputMode="numeric"
      autoComplete="off"
      maxLength={14}
      value={typed ?? ""}
      onChange={(e) => {
        const whole = parseWhole(e.target.value);
        onType(e.target.value, whole !== undefined && q.type === "money" ? whole * 100 : whole);
      }}
    />
  );
}

function thanks(audience: SurveyAudience, { name, here }: { name: string | null; here: boolean }): string {
  if (!name) return audience === "MERCHANT" ? "Si más adelante querés verlo funcionando, escribinos desde la página para comercios." : "Con tus respuestas elegimos a qué comercios sumar primero.";
  if (!here) return `Arrancamos por ${LAUNCH_CITY}. Te contactamos si llegamos a tu localidad.`;
  return audience === "MERCHANT" ? "Te escribimos para coordinar. Vamos con tus respuestas, así no te hacemos repetir nada." : "Te avisamos cuando puedas hacer tu primer pedido.";
}
