import { toArgentineMobile } from "./phone";

/**
 * Formularios de la web (ADR 0085): clientes, comercios y repartidores que dejan sus datos antes de
 * la apertura. Es lo que la gente DICE que haría: nunca se mezcla con los pedidos reales.
 */
export const INTEREST_AUDIENCES = ["CUSTOMER", "MERCHANT", "COURIER"] as const;
export type InterestAudience = (typeof INTEREST_AUDIENCES)[number];

export const WOULD_USE_LABELS = { YES: "Sí", MAYBE: "Puede ser", NO: "No creo" } as const;
export type WouldUse = keyof typeof WOULD_USE_LABELS;

export const ORDER_FREQUENCY_LABELS = { WEEKLY: "Todas las semanas", MONTHLY: "Alguna vez por mes", RARELY: "Casi nunca" } as const;
export type OrderFrequency = keyof typeof ORDER_FREQUENCY_LABELS;

export const INTEREST_CATEGORY_LABELS = {
  FOOD: "Comida",
  ICE_CREAM: "Helado",
  BAKERY: "Panadería",
  KIOSK: "Kiosco",
  GROCERY: "Súper y almacén",
  PHARMACY: "Farmacia",
  OTHER: "Otra cosa",
} as const;
export type InterestCategory = keyof typeof INTEREST_CATEGORY_LABELS;

export const MERCHANT_DELIVERY_LABELS = { OWN: "Sí, con alguien del local", HIRED: "Sí, con cadetes", NONE: "No, solo retiran" } as const;
export type MerchantDelivery = keyof typeof MERCHANT_DELIVERY_LABELS;

export const WEEKLY_ORDERS_LABELS = { NONE: "Ninguno", UP_TO_20: "Hasta 20", UP_TO_50: "Entre 20 y 50", OVER_50: "Más de 50" } as const;
export type WeeklyOrders = keyof typeof WEEKLY_ORDERS_LABELS;

export const AVAILABILITY_LABELS = { LUNCH: "Mediodía", DINNER: "Noche", WEEKEND: "Fin de semana" } as const;
export type CourierAvailability = keyof typeof AVAILABILITY_LABELS;

/** En qué anda cada persona que se anotó. La cambia el equipo desde el admin. */
export const INTEREST_STAGE_LABELS = {
  NEW: "Nuevo",
  CONTACTED: "Contactado",
  MEETING: "Reunión o demo",
  JOINED: "Sumado",
  DISCARDED: "Descartado",
} as const;
export type InterestStage = keyof typeof INTEREST_STAGE_LABELS;
export const INTEREST_STAGES = Object.keys(INTEREST_STAGE_LABELS) as InterestStage[];

const DAY_MS = 86_400_000;
const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** El lunes de la semana, en hora de Argentina («2026-12-14»). */
export function weekStart(date: Date): string {
  const local = new Date(date.getTime() - ARGENTINA_OFFSET_MS);
  return isoDay(local.getTime() - ((local.getUTCDay() + 6) % 7) * DAY_MS);
}

/** Las últimas `n` semanas, la actual al final. */
export function lastWeeks(n: number, now: Date): string[] {
  const current = Date.parse(weekStart(now));
  return Array.from({ length: n }, (_, i) => isoDay(current - (n - 1 - i) * 7 * DAY_MS));
}

/** `ANY`: una pantalla para elegir si es cliente o comercio. */
const SURVEY_PATH: Record<InterestAudience | "ANY", string> = { ANY: "/encuesta", CUSTOMER: "/encuesta/clientes", MERCHANT: "/encuesta/comercios", COURIER: "/encuesta/repartidores" };

/** Link de un formulario para una campaña: el origen dice después cuál funcionó. */
export function interestLink(siteUrl: string, audience: keyof typeof SURVEY_PATH, campaign: string): string {
  const source = cleanSource(campaign);
  return `${siteUrl.replace(/\/+$/, "")}${SURVEY_PATH[audience]}${source ? `?origen=${source}` : ""}`;
}

/** Un solo campo «celular o email». null = no es ninguno de los dos. */
export function parseContact(input: string): { phone: string; email: null } | { phone: null; email: string } | null {
  const value = input.trim();
  if (value.includes("@")) {
    return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? { phone: null, email: value.toLowerCase() } : null;
  }
  const phone = toArgentineMobile(value);
  return phone ? { phone, email: null } : null;
}

/** Para agrupar la misma localidad escrita con o sin tildes, mayúsculas o espacios de más. */
export const cityKey = (city: string): string =>
  city
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

/** De dónde vino («?origen=qr-plaza»): minúsculas, números y guiones, hasta 40 caracteres. */
export function cleanSource(source: string | null | undefined): string | null {
  const clean = (source ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return clean || null;
}
