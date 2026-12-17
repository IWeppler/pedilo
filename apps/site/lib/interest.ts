import { ApiError, createApiClient, type InterestBody, type SurveyBody, unwrap } from "@pedilo/api-client";
import { type InterestAudience, parseContact } from "@pedilo/domain";

import { API_URL } from "./config";

export type FieldErrors = Record<string, string>;

const value = (data: FormData, name: string) => String(data.get(name) ?? "").trim();

/** Arma el envío o dice qué falta, campo por campo. La API valida de nuevo. */
export function readForm(audience: InterestAudience, data: FormData, source: string | null): { body: InterestBody } | { errors: FieldErrors } {
  const errors: FieldErrors = {};
  const need = (name: string, message: string, min = 1) => {
    const v = value(data, name);
    if (v.length < min) errors[name] = message;
    return v;
  };
  const name = need("name", "Escribí tu nombre.", 2);
  const contact = value(data, "contact");
  const parsed = parseContact(contact);
  if (audience === "CUSTOMER" ? !parsed : !parsed?.phone) {
    errors.contact =
      audience === "CUSTOMER"
        ? "Escribí un celular con característica, sin 0 ni 15, o un email."
        : "Escribí el celular con característica, sin 0 ni 15. Por ejemplo: 3491 555123.";
  }
  const picked = need("city", "Elegí una opción.");
  const city = picked === "OTHER" ? need("otherCity", "Escribí el nombre de la localidad.", 2) : picked;
  const common = { name, contact, city, source, promoOptIn: data.get("promoOptIn") === "on", trap: value(data, "trap") || undefined };

  let answers: Record<string, unknown>;
  if (audience === "CUSTOMER") {
    answers = {
      wouldUse: need("wouldUse", "Elegí una opción."),
      orderFrequency: need("orderFrequency", "Elegí una opción."),
      categories: data.getAll("categories"),
    };
  } else if (audience === "MERCHANT") {
    answers = {
      businessName: need("businessName", "Escribí el nombre del comercio.", 2),
      category: need("category", "Elegí un rubro."),
      delivery: need("delivery", "Elegí una opción."),
      weeklyOrders: need("weeklyOrders", "Elegí una opción."),
    };
  } else {
    answers = { vehicle: need("vehicle", "Elegí con qué te movés."), availability: data.getAll("availability") };
    if (data.getAll("availability").length === 0) errors.availability = "Elegí al menos un momento.";
  }
  // Los valores de las opciones salen de las mismas listas que valida la API.
  return Object.keys(errors).length > 0 ? { errors } : { body: { audience, ...common, answers } as InterestBody };
}

const api = createApiClient({ baseUrl: API_URL });

/** null = se guardó; si no, el mensaje para mostrar. */
export const sendInterest = (body: InterestBody) => send(() => unwrap(api.POST("/v1/public/interest", { body })));
export const sendSurvey = (body: SurveyBody) => send(() => unwrap(api.POST("/v1/public/surveys", { body })));

async function send(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) return "Se mandaron muchos formularios desde esta conexión. Esperá unos minutos y probá de nuevo.";
    if (err instanceof ApiError && err.status === 400) return "Hay un dato que no pudimos leer. Revisá el formulario y probá de nuevo.";
    return "No pudimos enviar tus datos. Revisá tu conexión y probá de nuevo: lo que escribiste sigue acá.";
  }
}

const SOURCE_KEY = "voyya-origen";

/** «?origen=qr-plaza» (o utm_source) dice de dónde vino. Se recuerda mientras dure la visita. */
export function visitSource(): string | null {
  const params = new URLSearchParams(window.location.search);
  const found = (params.get("origen") ?? params.get("utm_source"))?.slice(0, 200) || null;
  try {
    if (found) window.sessionStorage.setItem(SOURCE_KEY, found);
    return found ?? window.sessionStorage.getItem(SOURCE_KEY);
  } catch {
    // Navegador con el almacenamiento bloqueado.
    return found;
  }
}
