import { cityKey, INTEREST_CATEGORY_LABELS, MERCHANT_DELIVERY_LABELS, WEEKLY_ORDERS_LABELS, WOULD_USE_LABELS } from "./interest";
import { formatARSWhole } from "./money";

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
  title: string;
  /** Lo que se cuenta de Voyya antes de preguntar. */
  intro?: string[];
  questions: SurveyQuestion[];
  when?: (a: SurveyAnswers) => boolean;
}

/** Lo que cuesta Voyya hoy (docs/MODELO-DE-NEGOCIO.md). Si cambia el precio, cambia la pregunta. */
export const SURVEY_PRICES = { serviceFeeMinor: 30_000, subscriptionMinor: 2_500_000 } as const;
/** Escritos como se leen en una frase: «$300». */
export const [SERVICE_FEE_TEXT, SUBSCRIPTION_TEXT] = [SURVEY_PRICES.serviceFeeMinor, SURVEY_PRICES.subscriptionMinor].map((n) => formatARSWhole(n).replace(/\s/g, "")) as [
  string,
  string,
];
const fee = SERVICE_FEE_TEXT;
const subscription = SUBSCRIPTION_TEXT;

/** Opción que no se combina con otras. */
const NONE = "NONE";
const ordered = (a: SurveyAnswers) => a.orders30d !== NONE;
const sells = (a: SurveyAnswers) => a.weeklyOrders !== NONE;

export const SURVEYS: Record<SurveyAudience, SurveyScreen[]> = {
  CUSTOMER: [
    {
      id: "frequency",
      title: "Tus pedidos",
      questions: [
        {
          type: "choice",
          key: "orders30d",
          label: "En los últimos 30 días, ¿cuántas veces pediste algo a domicilio?",
          options: { NONE: "Ninguna", ONE_OR_TWO: "1 o 2", THREE_TO_FIVE: "Entre 3 y 5", SIX_OR_MORE: "6 o más" },
          max: 1,
        },
      ],
    },
    {
      id: "last-order",
      title: "La última vez que pediste",
      when: ordered,
      questions: [
        {
          type: "choice",
          key: "knewMerchant",
          label: "¿Ya sabías a qué comercio pedirle?",
          title: "La última vez, ¿ya sabían a quién pedirle?",
          options: { YES: "Sí", BETWEEN_SOME: "Dudaba entre algunos", NO: "No" },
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
      title: "Cómo te fue con ese pedido",
      when: ordered,
      questions: [
        {
          type: "choice",
          key: "problems",
          label: "¿Qué te pasó?",
          title: "Qué les pasó con el último pedido",
          hint: "Hasta 2 opciones",
          options: {
            SLOW_REPLY: "Tardaron en contestar",
            NO_PRICES: "No encontré el menú o los precios",
            DELIVERY_COST: "No sabía cuánto salía el envío",
            CLOSED: "Estaba cerrado",
            NO_DELIVERY: "No hacían envíos",
            LATE: "Tardó más de lo que dijeron",
            NONE: "Nada, salió todo bien",
          },
          max: 2,
        },
        {
          type: "choice",
          key: "outcome",
          label: "¿Cómo terminó?",
          title: "Cómo terminó ese pedido",
          options: { ORDERED: "Les pedí a ellos", OTHER_MERCHANT: "Le pedí a otro comercio", PICKED_UP: "Lo fui a buscar", GAVE_UP: "No pedí nada" },
          max: 1,
        },
      ],
    },
    {
      id: "voyya",
      title: "Qué es Voyya",
      intro: [
        "Voyya junta a los comercios de Tostado en una app: ves quién está abierto, el menú y cuánto sale el envío antes de pedir. Después seguís el pedido hasta tu puerta.",
        `Cada pedido suma ${fee} de tarifa de servicio, además del envío.`,
      ],
      questions: [
        {
          type: "choice",
          key: "useful",
          label: "¿Para qué te serviría?",
          title: "Para qué les serviría Voyya",
          hint: "Hasta 2 opciones",
          options: {
            OPEN_NOW: "Saber quién está abierto",
            PRICES: "Ver menú y precios sin preguntar",
            NEW_PLACES: "Encontrar comercios que no conozco",
            PAY_ONLINE: "Pagar desde el celular",
            TRACK: "Saber por dónde viene",
            NONE: "No me serviría",
          },
          max: 2,
        },
        {
          type: "choice",
          key: "nextOrder",
          label: `Con esos ${fee}, ¿harías tu próximo pedido por Voyya?`,
          title: `¿Harían el próximo pedido por Voyya, con ${fee} de tarifa?`,
          options: WOULD_USE_LABELS,
          max: 1,
        },
        { type: "text", key: "dependsOn", label: "¿De qué dependería?", max: 300, optional: true },
      ],
    },
    {
      id: "merchants",
      title: "A quién sumamos primero",
      questions: [
        {
          type: "text",
          key: "wantedMerchants",
          label: "¿Qué comercios te gustaría encontrar?",
          hint: "Separalos con comas",
          max: 200,
          optional: true,
        },
        { type: "choice", key: "phoneOs", label: "¿Qué celular tenés?", options: { ANDROID: "Android", IPHONE: "iPhone", UNSURE: "No sé" }, max: 1 },
      ],
    },
  ],
  MERCHANT: [
    {
      id: "business",
      title: "Tu comercio",
      questions: [
        { type: "text", key: "businessName", label: "¿Cómo se llama?", max: 80 },
        { type: "choice", key: "category", label: "Rubro", options: INTEREST_CATEGORY_LABELS, max: 1 },
        { type: "choice", key: "role", label: "¿Qué hacés ahí?", title: "Quién contestó", options: { OWNER: "Soy el dueño o la dueña", MANAGER: "Estoy a cargo", EMPLOYEE: "Trabajo ahí" }, max: 1 },
      ],
    },
    {
      id: "orders",
      title: "Cómo vendés hoy",
      questions: [
        {
          type: "choice",
          key: "channels",
          label: "¿Por dónde te piden?",
          hint: "Podés elegir varias",
          options: { WHATSAPP: "WhatsApp", PHONE: "Teléfono", SOCIAL: "Instagram o Facebook", APP: "Otra app", COUNTER: "Solo en el local" },
          max: 5,
        },
        { type: "choice", key: "weeklyOrders", label: "¿Cuántos pedidos a domicilio hacés por semana?", options: WEEKLY_ORDERS_LABELS, max: 1 },
      ],
    },
    {
      id: "menu",
      title: "Alguien que no te conoce quiere pedirte",
      questions: [
        {
          type: "choice",
          key: "menuPlace",
          label: "¿Dónde encuentra tu menú con precios?",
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
      id: "manual",
      title: "Lo que hacés en cada pedido",
      when: sells,
      questions: [
        {
          type: "choice",
          key: "manualWork",
          label: "¿Qué hacés a mano?",
          title: "Qué hacen a mano en cada pedido",
          hint: "Hasta 3 opciones, las que más tiempo te llevan",
          options: {
            SEND_MENU: "Pasar el menú y los precios",
            WRITE_ORDER: "Anotar el pedido y la dirección",
            CALCULATE: "Calcular el total y el envío",
            CHECK_TRANSFERS: "Revisar si entró la transferencia",
            FIND_COURIER: "Conseguir quién lo lleve",
            ANSWER_STATUS: "Contestar «¿cuánto falta?»",
            NONE: "Nada de esto",
          },
          max: 3,
        },
      ],
    },
    {
      id: "lost",
      title: "Los pedidos que no llegaste a vender",
      when: sells,
      questions: [
        { type: "number", key: "lostOrders", label: "La semana pasada, ¿cuántos calculás que se te cayeron?", hint: "Si no perdiste ninguno, poné 0", max: 500 },
        { type: "money", key: "ticketMinor", label: "¿Cuánto gasta un cliente en un pedido?", hint: "Más o menos, en pesos", max: 100_000_000 },
        {
          type: "choice",
          key: "lostReasons",
          label: "¿Por qué se caen?",
          title: "Por qué se les caen pedidos",
          hint: "Hasta 2 opciones",
          options: {
            NO_REPLY: "No llego a contestar",
            NO_COURIER: "No tengo quién lo lleve",
            KITCHEN_FULL: "No doy abasto para prepararlo",
            PAYMENT: "Se complica el pago",
            NONE: "No se me caen",
          },
          max: 2,
        },
      ],
    },
    {
      id: "no-orders",
      title: "Todavía no hacés envíos",
      when: (a) => !sells(a),
      questions: [
        {
          type: "choice",
          key: "noDeliveryReason",
          label: "¿Cuál es el motivo principal?",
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
      title: "Los envíos",
      when: sells,
      questions: [
        { type: "choice", key: "delivery", label: "¿Hoy hacés envíos?", options: MERCHANT_DELIVERY_LABELS, max: 1 },
        {
          type: "choice",
          key: "peakDelivery",
          label: "En las horas de más trabajo, ¿te alcanza la gente para repartir?",
          when: (a) => a.delivery !== NONE,
          options: { ENOUGH: "Siempre alcanza", SOMETIMES: "A veces falta", OFTEN: "Casi siempre falta" },
          max: 1,
        },
      ],
    },
    {
      id: "voyya",
      title: "Qué es Voyya",
      intro: [
        "Voyya junta a los comercios de Tostado en una app. El pedido te llega completo: qué quiere, adónde va y cómo paga. Vos lo aceptás y el cliente lo sigue solo.",
        "La venta la cobrás vos. Podés repartir con tu gente o con repartidores de Voyya.",
      ],
      questions: [
        {
          type: "choice",
          key: "value",
          label: "¿Qué te serviría más?",
          title: "Qué les serviría más de Voyya",
          hint: "Hasta 2 opciones",
          options: {
            NEW_CUSTOMERS: "Que me encuentren clientes nuevos",
            FULL_ORDERS: "Recibir el pedido completo, sin anotar",
            PAID: "Saber que ya está pago",
            COURIERS: "Tener repartidores cuando me faltan",
            STATUS: "No contestar más «¿cuánto falta?»",
            NONE: "Nada de esto",
          },
          max: 2,
        },
        { type: "text", key: "doubts", label: "¿Qué te haría dudar?", hint: "Por ejemplo, del pago o de los repartidores", max: 300, optional: true },
      ],
    },
    {
      id: "price",
      title: "Cuánto cuesta",
      intro: [
        `El primer mes es gratis. Después son ${subscription} por mes, vendas lo que vendas, sin comisión por pedido.`,
        `El cliente paga ${fee} de tarifa de servicio en cada pedido, además del envío.`,
      ],
      questions: [
        { type: "choice", key: "price", label: `Después del mes gratis, ¿lo contratarías a ${subscription} por mes?`, options: WOULD_USE_LABELS, max: 1 },
        { type: "number", key: "ordersNeeded", label: "¿Cuántos pedidos nuevos por mes tendría que traerte para que te convenga?", max: 5000, optional: true },
      ],
    },
    {
      id: "next-step",
      title: "Cómo seguimos",
      questions: [
        {
          type: "choice",
          key: "nextStep",
          label: "¿Qué te gustaría hacer ahora?",
          options: {
            DEMO: "Verlo funcionando",
            SHARE_MENU: "Pasarles mi menú para que lo carguen",
            PILOT: "Recibir pedidos reales en la prueba",
            NOTHING: "Nada por ahora",
          },
          max: 1,
        },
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

/** Comercios que pidieron los clientes, del más nombrado al menos. Cada persona cuenta una vez por comercio. */
export function requestedMerchants(texts: string[]): { name: string; count: number }[] {
  const found = new Map<string, { name: string; count: number }>();
  for (const text of texts) {
    const names = new Map(
      text
        .split(/[,;\n]/)
        .map((n) => n.trim().replace(/\s+/g, " ").replace(/\.+$/, ""))
        .filter((n) => n.length > 1)
        .map((n) => [cityKey(n), n]),
    );
    for (const [key, name] of names) {
      const entry = found.get(key);
      if (entry) entry.count++;
      else found.set(key, { name, count: 1 });
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

const FREQUENCY: Record<string, "WEEKLY" | "MONTHLY" | "RARELY"> = { NONE: "RARELY", ONE_OR_TWO: "MONTHLY", THREE_TO_FIVE: "WEEKLY", SIX_OR_MORE: "WEEKLY" };

/** Las respuestas del cuestionario con la forma del formulario corto (ADR 0085). */
export function signupAnswers(audience: SurveyAudience, a: SurveyAnswers) {
  return audience === "MERCHANT"
    ? { businessName: a.businessName, category: a.category, delivery: a.delivery ?? NONE, weeklyOrders: a.weeklyOrders }
    : { wouldUse: a.nextOrder, orderFrequency: FREQUENCY[String(a.orders30d)], categories: [] };
}
