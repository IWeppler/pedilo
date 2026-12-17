import { INTEREST_CATEGORY_LABELS, MERCHANT_DELIVERY_LABELS, WEEKLY_ORDERS_LABELS, WOULD_USE_LABELS } from "./interest";

/**
 * Cuestionarios para clientes y comercios (ADR 0089). Las preguntas se definen una sola vez acá: la
 * web las muestra, la API las valida y el admin las cuenta.
 */
export type SurveyAudience = "CUSTOMER" | "MERCHANT";
export type SurveyAnswers = Record<string, string | string[] | number | undefined>;
/** Ya validadas: solo las que contestó. */
export type SurveyRecord = Record<string, string | string[] | number>;

interface BaseQuestion {
  key: string;
  label: string;
  /** Cómo se nombra en los resultados, donde la pregunta sola no se entiende. */
  title?: string;
  hint?: string;
  optional?: boolean;
  /** Solo se pregunta si se cumple. */
  when?: (a: SurveyAnswers) => boolean;
}
export interface ChoiceQuestion extends BaseQuestion {
  type: "choice";
  options: Record<string, string>;
  /** Cuántas se pueden elegir. 1 = una sola. */
  max: number;
}
export interface NumberQuestion extends BaseQuestion {
  type: "number" | "money";
  max: number;
}
export interface TextQuestion extends BaseQuestion {
  type: "text";
  max: number;
}
export type SurveyQuestion = ChoiceQuestion | NumberQuestion | TextQuestion;

export interface SurveyScreen {
  id: string;
  /** Si falta, el título es la primera pregunta. */
  title?: string;
  /** Lo que se cuenta de Voyya antes de preguntar. */
  intro?: string[];
  questions: SurveyQuestion[];
  when?: (a: SurveyAnswers) => boolean;
}

/** Opción que no se combina con otras. */
const NONE = "NONE";
const ordered = (a: SurveyAnswers) => a.orders30d !== NONE;
const sells = (a: SurveyAnswers) => a.weeklyOrders !== NONE;

const PERSON_NAME: TextQuestion = { type: "text", key: "personName", label: "Tu nombre", max: 80, optional: true };
/** Farmacias no sumamos por ahora: quien tenga una la escribe en «Otra cosa». */
const { PHARMACY: _, ...withoutPharmacy } = INTEREST_CATEGORY_LABELS;
export const SURVEY_CATEGORIES = withoutPharmacy;

// Pocas pantallas, aunque alguna tenga dos preguntas: ver muchos pasos hace abandonar.
export const SURVEYS: Record<SurveyAudience, SurveyScreen[]> = {
  CUSTOMER: [
    {
      id: "frequency",
      questions: [
        {
          type: "choice",
          key: "orders30d",
          label: "En los últimos 30 días, ¿cuántas veces pediste algo a domicilio?",
          options: { NONE: "Ninguna", ONE_TO_THREE: "Entre 1 y 3", FOUR_TO_TEN: "Entre 4 y 10", MORE_THAN_TEN: "Más de 10" },
          max: 1,
        },
      ],
    },
    {
      id: "last-order",
      when: ordered,
      questions: [
        {
          type: "choice",
          key: "knewMerchant",
          label: "La última vez, ¿ya sabías a quién pedirle?",
          title: "La última vez, ¿ya sabían a quién pedirle?",
          options: { YES: "Sí", BETWEEN_SOME: "Dudaba", NO: "No" },
          max: 1,
        },
        {
          type: "choice",
          key: "searchedIn",
          label: "¿Dónde buscaste el menú o el precio?",
          title: "Dónde buscaron el menú o el precio",
          options: {
            WHATSAPP: "Por WhatsApp",
            INSTAGRAM: "En Instagram o Facebook",
            GOOGLE: "En Google",
            ASKED: "Le pregunté a alguien",
            KNEW: "Ya lo sabía",
            OTHER: "En otro lado",
          },
          max: 1,
        },
      ],
    },
    {
      id: "problems",
      when: ordered,
      questions: [
        {
          type: "choice",
          key: "problems",
          label: "¿Qué te pasó con ese pedido?",
          title: "Qué les pasó con el último pedido",
          hint: "Podés elegir todas las que quieras",
          options: {
            SLOW_REPLY: "Tardaron en contestar",
            NO_PRICES: "No encontré el menú o los precios",
            DELIVERY_COST: "No sabía cuánto salía el envío",
            CLOSED: "Estaba cerrado",
            NO_DELIVERY: "No hacían envíos",
            LATE: "Tardó más de lo que dijeron",
            NONE: "Nada, salió todo bien",
          },
          max: 7,
        },
      ],
    },
    {
      id: "outcome",
      when: ordered,
      questions: [
        {
          type: "choice",
          key: "outcome",
          label: "¿Cómo terminó ese pedido?",
          title: "Cómo terminó ese pedido",
          options: { ORDERED: "Les pedí a ellos", OTHER_MERCHANT: "Le pedí a otro comercio", PICKED_UP: "Lo fui a buscar", GAVE_UP: "No pedí nada" },
          max: 1,
        },
      ],
    },
    {
      id: "voyya",
      title: "Con Voyya pedís sin preguntar",
      intro: ["Ves qué comercios de Tostado están abiertos, el menú con precios y cuánto sale el envío. Pagás desde el celular y seguís el pedido hasta tu puerta."],
      questions: [
        { type: "choice", key: "nextOrder", label: "¿Harías tu próximo pedido por Voyya?", title: "¿Harían el próximo pedido por Voyya?", options: WOULD_USE_LABELS, max: 1 },
        {
          type: "text",
          key: "dependsOn",
          label: "¿De qué dependería?",
          title: "De qué dependería",
          when: (a) => a.nextOrder === "MAYBE" || a.nextOrder === "NO",
          max: 300,
          optional: true,
        },
      ],
    },
    {
      id: "price",
      questions: [
        {
          type: "choice",
          key: "feeStyle",
          label: "¿Cómo te parecería mejor pagar por usar la app?",
          title: "Cómo preferirían pagar la app",
          hint: "Aparte del envío. Lo estamos definiendo",
          options: {
            PER_ORDER: "Un monto por pedido",
            PERCENT: "Un porcentaje del pedido",
            MONTHLY: "Un abono por mes",
            MERCHANT_PAYS: "Que pague el comercio",
            UNSURE: "No sé, depende",
          },
          max: 1,
        },
        { type: "text", key: "fairPrice", label: "¿Cuánto te parecería justo?", title: "Cuánto les parecería justo", max: 300, optional: true },
      ],
    },
    {
      id: "contact",
      questions: [
        { type: "choice", key: "phoneOs", label: "¿Qué celular tenés?", title: "Qué celular tienen", options: { ANDROID: "Android", IPHONE: "iPhone", UNSURE: "No sé" }, max: 1 },
        PERSON_NAME,
      ],
    },
  ],
  MERCHANT: [
    {
      id: "business",
      questions: [
        { type: "text", key: "businessName", label: "¿Cómo se llama?", max: 80 },
        { type: "choice", key: "role", label: "¿Qué hacés ahí?", title: "Quién contestó", options: { OWNER: "Soy el dueño o la dueña", MANAGER: "Estoy a cargo", EMPLOYEE: "Trabajo ahí" }, max: 1 },
      ],
    },
    {
      id: "category",
      questions: [
        { type: "choice", key: "category", label: "¿Qué vendés?", title: "Rubro", options: SURVEY_CATEGORIES, max: 1 },
        { type: "text", key: "categoryOther", label: "¿Qué cosa?", max: 80, when: (a) => a.category === "OTHER" },
      ],
    },
    {
      id: "orders",
      questions: [
        {
          type: "choice",
          key: "channels",
          label: "¿Por dónde te piden?",
          title: "Por dónde les piden",
          hint: "Podés elegir todas las que quieras",
          options: { WHATSAPP: "WhatsApp", PHONE: "Teléfono", SOCIAL: "Instagram o Facebook", APP: "Otra app", COUNTER: "Solo en el local" },
          max: 5,
        },
        { type: "choice", key: "weeklyOrders", label: "¿Cuántos pedidos a domicilio hacés por semana?", title: "Pedidos a domicilio por semana", options: WEEKLY_ORDERS_LABELS, max: 1 },
      ],
    },
    {
      id: "menu",
      questions: [
        {
          type: "choice",
          key: "menuPlace",
          label: "Si alguien no te conoce, ¿dónde encuentra tu menú con precios?",
          title: "Dónde encuentra el menú un cliente nuevo",
          options: {
            ON_REQUEST: "Me lo tiene que pedir",
            SOCIAL: "En Instagram o Facebook",
            WHATSAPP: "En el catálogo de WhatsApp",
            WEB: "En una web o una app",
            COUNTER: "Solo en el local",
          },
          max: 1,
        },
      ],
    },
    {
      id: "lost",
      title: "Los pedidos que no llegaste a vender",
      when: sells,
      questions: [
        { type: "number", key: "lostOrders", label: "¿Cuántos pedidos se te cayeron la semana pasada?", hint: "Si no perdiste ninguno, poné 0", max: 500 },
        { type: "money", key: "ticketMinor", label: "¿Cuánto gasta un cliente en un pedido?", hint: "Más o menos, en pesos", max: 100_000_000 },
      ],
    },
    {
      id: "no-orders",
      when: (a) => !sells(a),
      questions: [
        {
          type: "choice",
          key: "noDeliveryReason",
          label: "¿Por qué no hacés envíos?",
          title: "Por qué no hacen envíos",
          options: {
            NO_COURIER: "No tengo quién lleve los pedidos",
            NO_TIME: "No llego a atender mensajes y el local",
            NO_DEMAND: "Casi nadie me lo pide",
            COST: "No me cierran los números",
            NOT_INTERESTED: "No me interesa",
          },
          max: 1,
        },
      ],
    },
    {
      id: "delivery",
      when: sells,
      questions: [
        { type: "choice", key: "delivery", label: "¿Hoy hacés envíos?", title: "Si hacen envíos", options: MERCHANT_DELIVERY_LABELS, max: 1 },
        {
          type: "choice",
          key: "peakDelivery",
          label: "En las horas de más trabajo, ¿te alcanza la gente para repartir?",
          title: "Si les alcanza la gente para repartir en las horas de más trabajo",
          when: (a) => a.delivery !== undefined && a.delivery !== NONE,
          options: { ENOUGH: "Siempre", SOMETIMES: "A veces no", OFTEN: "Casi nunca" },
          max: 1,
        },
      ],
    },
    {
      id: "need",
      questions: [
        {
          type: "choice",
          key: "value",
          label: "Si pudieras resolver algo ya, ¿qué sería?",
          title: "Qué resolverían primero",
          hint: "Elegí hasta 2, lo más importante para vos",
          options: {
            NEW_CUSTOMERS: "Que me encuentren clientes nuevos",
            FULL_ORDERS: "Recibir pedidos completos sin anotar",
            PAID: "Saber que ya está pago",
            COURIERS: "Tener repartidores cuando me faltan",
            STATUS: "No contestar más «¿cuánto falta?»",
            NONE: "Nada de esto",
          },
          max: 2,
        },
      ],
    },
    {
      id: "voyya",
      title: "Con Voyya te piden sin que anotes nada",
      intro: [
        "Te encuentran clientes nuevos y el pedido te llega completo. Vos cobrás la venta y repartís con tu gente o con la nuestra.",
        "El menú lo cargamos nosotros: mandanos fotos y listo. O sacale una foto vos y el sistema lo arma solo.",
      ],
      questions: [{ type: "text", key: "doubts", label: "¿Qué te haría dudar?", title: "Qué los haría dudar", max: 300, optional: true }],
    },
    {
      id: "price",
      questions: [
        {
          type: "choice",
          key: "priceStyle",
          label: "¿Cómo preferirías pagar Voyya?",
          title: "Cómo preferirían pagar Voyya",
          hint: "Todavía estamos definiendo el precio y queremos que te cierre",
          options: { FIXED: "Un fijo por mes", COMMISSION: "Una comisión por pedido", MIX: "Un fijo bajo más comisión", UNSURE: "No sé, depende" },
          max: 1,
        },
        { type: "text", key: "fairPrice", label: "¿Cuánto te parecería justo?", title: "Cuánto les parecería justo", hint: "Un monto, un porcentaje o lo que se te ocurra", max: 300, optional: true },
      ],
    },
    {
      id: "contact",
      questions: [
        {
          type: "choice",
          key: "nextStep",
          label: "¿Qué te gustaría hacer ahora?",
          title: "Qué quieren hacer ahora",
          options: { DEMO: "Verlo funcionando", SHARE_MENU: "Que carguen mi menú", PILOT: "Probar con pedidos reales", NOTHING: "Nada por ahora" },
          max: 1,
        },
        PERSON_NAME,
      ],
    },
  ],
};

/** Las pantallas y preguntas que corresponden según lo contestado hasta ahora. */
export const surveyScreens = (audience: SurveyAudience, answers: SurveyAnswers): SurveyScreen[] =>
  SURVEYS[audience]
    .filter((s) => !s.when || s.when(answers))
    .map((s) => ({ ...s, questions: s.questions.filter((q) => !q.when || q.when(answers)) }));

export const surveyQuestions = (audience: SurveyAudience): SurveyQuestion[] => SURVEYS[audience].flatMap((s) => s.questions);

/** Qué tiene de malo una respuesta, o null si está bien. */
export function surveyError(q: SurveyQuestion, value: SurveyAnswers[string]): string | null {
  if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0) || (typeof value === "string" && !value.trim())) {
    return q.optional ? null : q.type === "choice" ? "Elegí una opción." : "Completá este dato.";
  }
  if (q.type === "choice") {
    const picked = Array.isArray(value) ? value : [value];
    if ((q.max === 1) === Array.isArray(value) || !picked.every((v) => typeof v === "string" && Object.hasOwn(q.options, v))) return "Elegí una opción.";
    if (picked.length > 1 && picked.includes(NONE)) return `«${q.options[NONE]}» va sola.`;
    return new Set(picked).size > q.max || picked.length > q.max ? `Elegí hasta ${q.max}.` : null;
  }
  if (q.type === "text") return typeof value !== "string" || value.trim().length > q.max ? `Hasta ${q.max} letras.` : null;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= q.max ? null : "Escribí un número, sin letras.";
}

/** Valida y deja solo las respuestas de las preguntas que le tocaban. */
export function checkSurvey(
  audience: SurveyAudience,
  answers: SurveyAnswers,
): { ok: true; answers: SurveyRecord } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const clean: SurveyRecord = {};
  for (const q of surveyScreens(audience, answers).flatMap((s) => s.questions)) {
    const value = answers[q.key];
    const error = surveyError(q, value);
    if (error) errors[q.key] = error;
    else if (value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0)) clean[q.key] = typeof value === "string" ? value.trim() : value;
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, answers: clean };
}

const ROUND_MINOR = 500_000;

/** Lo que un comercio deja de vender por mes según sus propios números. Para abajo, a $5.000. */
export function lostPerMonthMinor(lostPerWeek: unknown, ticketMinor: unknown): number | null {
  if (typeof lostPerWeek !== "number" || typeof ticketMinor !== "number") return null;
  const total = Math.floor((lostPerWeek * ticketMinor * 52) / 12 / ROUND_MINOR) * ROUND_MINOR;
  return total > 0 ? total : null;
}

const FREQUENCY: Record<string, "WEEKLY" | "MONTHLY" | "RARELY"> = { NONE: "RARELY", ONE_TO_THREE: "MONTHLY", FOUR_TO_TEN: "WEEKLY", MORE_THAN_TEN: "WEEKLY" };

/** Las respuestas del cuestionario con la forma del formulario corto (ADR 0085). */
export function signupAnswers(audience: SurveyAudience, a: SurveyAnswers) {
  return audience === "MERCHANT"
    ? { businessName: a.businessName, category: a.category, delivery: a.delivery ?? NONE, weeklyOrders: a.weeklyOrders }
    : { wouldUse: a.nextOrder, orderFrequency: FREQUENCY[String(a.orders30d)], categories: [] };
}
