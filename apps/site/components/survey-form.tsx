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
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from "react";

import { PRIVACY_URL } from "@/lib/config";
import { type FieldErrors, sendSurvey, visitSource } from "@/lib/interest";

import { Choices, Errors, Field, LongField, Trap } from "./form-fields";
import { ADVANCE_MS, Progress, StepActions, StepTitle } from "./step";

/** Lo contestado se guarda mientras dure la visita: volver atrás en el celular no borra nada. El contacto no se guarda. */
const storageKey = (audience: SurveyAudience) => `voyya-cuestionario-3-${audience}`;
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

/** `opening`: el título de la página, que solo va en la primera pantalla. */
export function SurveyForm({ audience, opening }: { audience: SurveyAudience; opening: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const advance = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [contact, setContact] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [sent, setSent] = useState<{ name: string; contact: boolean } | null>(null);

  const { answers, numbers } = draft;
  const screens = surveyScreens(audience, answers);
  const step = Math.min(draft.step, screens.length - 1);
  const screen = screens[step]!;
  const last = step === screens.length - 1;
  const loss = lostPerMonthMinor(answers.lostOrders, answers.ticketMinor);
  const isMerchant = audience === "MERCHANT";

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
  /** Al tocar la última opción única de la pantalla, pasa sola a la siguiente. */
  const answerAndAdvance = (key: string, value: string) => {
    answer(key, value);
    clearTimeout(advance.current);
    const given = { ...answers, [key]: value };
    // Si en la pantalla queda algo por contestar o para escribir, espera.
    const { questions } = surveyScreens(audience, given)[step]!;
    if (questions.every((q) => q.type === "choice" && given[q.key] !== undefined)) advance.current = setTimeout(() => goTo(step + 1, given), ADVANCE_MS);
  };

  function goTo(next: number, given = answers) {
    clearTimeout(advance.current);
    change({ ...draft, answers: given, step: next });
    setErrors({});
    setFailed(null);
    // Quien usa lector de pantalla o teclado sigue desde el título nuevo.
    requestAnimationFrame(() => title.current?.focus());
  }

  function contactErrors(): FieldErrors {
    if (!last || !contact.trim()) return {};
    const parsed = parseContact(contact);
    if (isMerchant ? parsed?.phone : parsed) return {};
    return {
      contact: isMerchant
        ? "Escribí el celular con característica, sin 0 ni 15, o dejalo vacío. Por ejemplo: 3491 555123."
        : "Escribí un celular con característica, sin 0 ni 15, o un email. También podés dejarlo vacío.",
    };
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

    const trap = String(new FormData(event.currentTarget).get("trap") ?? "");
    // Sin las respuestas vacías, que no viajan en JSON.
    const given = Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== undefined)) as SurveyBody["answers"];
    setFailed(null);
    setSending(true);
    const problem = await sendSurvey({ audience, answers: given, contact: contact.trim() || null, source: visitSource(), ...(trap && { trap }) });
    setSending(false);
    if (problem) return setFailed(problem);
    writeDraft(audience, null);
    setSent({ name: typeof answers.personName === "string" ? answers.personName.trim() : "", contact: contact.trim() !== "" });
  }

  if (sent) {
    return (
      <div className="steps">
        <Progress step={1} total={1} />
        <div className="step-body sent">
          <StepTitle id="pregunta" ref={title}>
            {sent.name ? `Listo, ${sent.name}` : "Gracias por contestar"}
          </StepTitle>
          <p>{thanks(audience, sent.contact, answers.nextStep)}</p>
        </div>
      </div>
    );
  }

  const heading = screen.title ? undefined : screen.questions[0];
  return (
    <Errors value={errors}>
      {/* method="post": si alguien envía antes de que cargue la página, los datos no quedan en la dirección. */}
      <form ref={form} className="steps" method="post" noValidate onSubmit={submit} aria-busy={sending}>
        <Progress step={step} total={screens.length} />
        <div className="step-body" key={screen.id}>
          {step === 0 && opening}
          <StepTitle id="pregunta" ref={title}>
            {screen.title ?? heading?.label}
          </StepTitle>
          {screen.intro?.map((text) => (
            <p key={text}>{text}</p>
          ))}
          {screen.questions.map((q) => (
            <Question
              key={q.key}
              question={q}
              labelledBy={q === heading ? "pregunta" : undefined}
              value={answers[q.key]}
              typed={numbers[q.key]}
              onAnswer={(value) => answer(q.key, value)}
              onTap={last ? undefined : (value) => answerAndAdvance(q.key, value)}
              onType={(text, value) => {
                clearError(q.key);
                change({ step, answers: { ...answers, [q.key]: value }, numbers: { ...numbers, [q.key]: text } });
              }}
            />
          ))}
          {screen.id === "lost" && (
            <p role="status" className="loss">
              {loss && (
                <>
                  Dejás de vender unos <strong>{formatARSWhole(loss).replace(/\s/g, "")} por mes</strong>
                </>
              )}
            </p>
          )}
          {last && (
            <>
              <Field
                name="contact"
                label={isMerchant ? "Tu celular (opcional)" : "Tu celular o email (opcional)"}
                placeholder="3491 555123"
                {...(isMerchant ? { type: "tel", autoComplete: "tel", maxLength: 30 } : { autoCapitalize: "none", maxLength: 254 })}
                value={contact}
                onChange={(e) => {
                  clearError("contact");
                  setContact(e.target.value);
                }}
              />
              <p className="small">
                Tus datos son solo para contactarte y los borramos si lo pedís.{" "}
                <a href={PRIVACY_URL}>Política de privacidad</a>
              </p>
            </>
          )}
          <Trap />
          {failed && (
            <p className="problem" role="alert">
              {failed}
            </p>
          )}
          <noscript>
            <p className="problem">Para contestar, activá JavaScript en tu navegador.</p>
          </noscript>
        </div>
        <StepActions first={step === 0} busy={sending} label={sending ? "Enviando…" : last ? "Enviar" : "Siguiente"} onBack={() => goTo(step - 1)} />
      </form>
    </Errors>
  );
}

interface QuestionProps {
  question: SurveyQuestion;
  labelledBy: string | undefined;
  value: SurveyAnswers[string];
  /** El número tal como lo escribió. */
  typed: string | undefined;
  onAnswer: (value: SurveyAnswers[string]) => void;
  /** Al tocar una opción única. */
  onTap: ((value: string) => void) | undefined;
  onType: (text: string, value: number | undefined) => void;
}

function Question({ question: q, value, labelledBy, typed, onAnswer, onTap, onType }: QuestionProps) {
  const label = q.optional ? `${q.label} (opcional)` : q.label;
  const common = { name: q.key, label, labelledBy, hint: q.hint };
  if (q.type === "choice") {
    const picked = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
    const toggle = (option: string) => {
      if (q.max === 1) return onAnswer(option);
      if (picked.includes(option)) return onAnswer(picked.filter((p) => p !== option));
      // «Nada de esto» va sola: elegirla saca las otras, y al revés.
      onAnswer(option === "NONE" ? [option] : [...picked.filter((p) => p !== "NONE"), option]);
    };
    return <Choices {...common} options={q.options} multiple={q.max > 1} picked={picked} onPick={toggle} onTap={q.max === 1 ? onTap : undefined} />;
  }
  if (q.type === "text") {
    const props = { ...common, maxLength: q.max, value: typeof value === "string" ? value : "" };
    return q.max > 80 ? <LongField {...props} onChange={(e) => onAnswer(e.target.value)} /> : <Field {...props} onChange={(e) => onAnswer(e.target.value)} />;
  }
  return (
    <Field
      {...common}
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

function thanks(audience: SurveyAudience, contact: boolean, nextStep: SurveyAnswers[string]): string {
  if (audience === "CUSTOMER") return contact ? "Te avisamos cuando puedas hacer tu primer pedido." : "Tus respuestas nos ayudan a armar Voyya como la necesitás.";
  if (nextStep === "NOTHING") return "Tus respuestas nos ayudan a armar Voyya como la necesitás.";
  return contact ? "Te escribimos para coordinar. Vamos con tus respuestas, así no te hacemos repetir nada." : "Ya anotamos qué querés hacer. Avisanos por donde te llegó este link y lo coordinamos.";
}
