/**
 * Campañas y momentos del inicio (ADR 0104). Voyya arma colecciones según lo que pasa en el pueblo
 * (un clásico, San Valentín, la fiesta local) y, cuando no hay ninguna, según la hora del día. Todo
 * se programa desde el admin: aparece y se va sola, sin publicar una versión nueva de la app.
 */

export const CampaignPhase = { SCHEDULED: "SCHEDULED", LIVE: "LIVE", PAUSED: "PAUSED", ENDED: "ENDED" } as const;
export type CampaignPhase = (typeof CampaignPhase)[keyof typeof CampaignPhase];

export const CAMPAIGN_PHASE_LABELS: Record<CampaignPhase, string> = {
  SCHEDULED: "Programada",
  LIVE: "Activa",
  PAUSED: "Pausada",
  ENDED: "Terminada",
};

export interface CampaignWindow {
  startsAt: Date;
  endsAt: Date;
  /** Franja diaria en minutos del día (hora de la ciudad). Sin franja, todo el día. Si `to <= from`, cruza la medianoche. */
  dailyFromMinute: number | null;
  dailyToMinute: number | null;
  /** Días de la semana (0 = domingo). Vacío, todos. */
  weekdays: readonly number[];
  paused: boolean;
}

/** En qué está la campaña. Activa no quiere decir que se vea ahora: eso lo dice `campaignShowsNow`. */
export function campaignPhase(c: CampaignWindow, now: Date): CampaignPhase {
  if (now >= c.endsAt) return CampaignPhase.ENDED;
  if (c.paused) return CampaignPhase.PAUSED;
  if (now < c.startsAt) return CampaignPhase.SCHEDULED;
  return CampaignPhase.LIVE;
}

/** Si la campaña activa se muestra en este momento del día. */
export function campaignShowsNow(c: CampaignWindow, local: { weekday: number; minute: number }): boolean {
  const { dailyFromMinute: from, dailyToMinute: to } = c;
  let weekday = local.weekday;
  if (from != null && to != null && from !== to) {
    const overnight = to < from;
    const inside = overnight ? local.minute >= from || local.minute < to : local.minute >= from && local.minute < to;
    if (!inside) return false;
    // Pasada la medianoche, la noche sigue siendo del día anterior.
    if (overnight && local.minute < to) weekday = (weekday + 6) % 7;
  }
  return c.weekdays.length === 0 || c.weekdays.includes(weekday);
}

/** Momentos del día: la colección del inicio cuando no hay una campaña. */
export const DaypartKey = { BREAKFAST: "BREAKFAST", LUNCH: "LUNCH", SNACK: "SNACK", DINNER: "DINNER" } as const;
export type DaypartKey = (typeof DaypartKey)[keyof typeof DaypartKey];

export interface Daypart {
  key: DaypartKey;
  /** Nombre en el admin. */
  name: string;
  title: string;
  fromMinute: number;
  /** Exclusivo; si es menor que `fromMinute`, cruza la medianoche. */
  toMinute: number;
  /** Tipos de comida que se usan si el admin no eligió otros. */
  defaultFoodTypes: readonly string[];
}

export const DAYPARTS: readonly Daypart[] = [
  { key: "BREAKFAST", name: "Desayuno", title: "Arrancá bien el día", fromMinute: 6 * 60, toMinute: 11 * 60, defaultFoodTypes: ["cafeteria", "panaderia", "saludable"] },
  {
    key: "LUNCH",
    name: "Almuerzo",
    title: "¿Qué almorzamos hoy?",
    fromMinute: 11 * 60,
    toMinute: 15 * 60 + 30,
    defaultFoodTypes: ["milanesas", "pastas", "parrilla", "empanadas", "lomitos-y-sandwiches", "saludable", "pizzas", "hamburguesas"],
  },
  { key: "SNACK", name: "Merienda", title: "Algo rico para la merienda", fromMinute: 15 * 60 + 30, toMinute: 19 * 60, defaultFoodTypes: ["cafeteria", "panaderia", "postres", "helados", "snacks"] },
  {
    key: "DINNER",
    name: "Cena",
    title: "La cena está resuelta",
    fromMinute: 19 * 60,
    toMinute: 60,
    defaultFoodTypes: ["pizzas", "hamburguesas", "empanadas", "sushi", "lomitos-y-sandwiches", "milanesas", "parrilla", "cervezas"],
  },
];

/** El momento del día en la ciudad, con el título del fin de semana cuando corresponde. Entre la 1 y las 6, ninguno. */
export function currentDaypart(local: { weekday: number; minute: number }): { key: DaypartKey; title: string } | null {
  const part = DAYPARTS.find((d) =>
    d.toMinute > d.fromMinute ? local.minute >= d.fromMinute && local.minute < d.toMinute : local.minute >= d.fromMinute || local.minute < d.toMinute,
  );
  if (!part) return null;
  // La cena de pasada la medianoche es de la noche anterior.
  const weekday = part.key === "DINNER" && local.minute < part.toMinute ? (local.weekday + 6) % 7 : local.weekday;
  if (part.key === "DINNER" && (weekday === 5 || weekday === 6)) return { key: part.key, title: "El finde se disfruta" };
  if (part.key === "LUNCH" && weekday === 0) return { key: part.key, title: "Domingo sin cocinar" };
  return { key: part.key, title: part.title };
}

/** Domingo de Pascua (algoritmo de Meeus/Butcher, calendario gregoriano). */
export function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

export interface CampaignTemplate {
  key: string;
  name: string;
  title: string;
  subtitle: string;
  /** Tipos de comida sugeridos. */
  foodTypes: readonly string[];
  /** Fechas del año (mes 1-12) o `null` si cambian cada vez (un partido, la fiesta del pueblo). */
  dates: ((year: number) => { from: { month: number; day: number }; to: { month: number; day: number } }) | null;
  dailyFrom?: string;
  dailyTo?: string;
}

const fixed = (fromMonth: number, fromDay: number, toMonth = fromMonth, toDay = fromDay) => () => ({
  from: { month: fromMonth, day: fromDay },
  to: { month: toMonth, day: toDay },
});

/** Del jueves santo al domingo de Pascua. */
function holyWeek(year: number) {
  const easter = easterSunday(year);
  const thursday = new Date(Date.UTC(year, easter.month - 1, easter.day - 3));
  return { from: { month: thursday.getUTCMonth() + 1, day: thursday.getUTCDate() }, to: easter };
}

/** Plantillas para armar una campaña en dos clics. Las de fecha fija se cargan solas. */
export const CAMPAIGN_TEMPLATES: readonly CampaignTemplate[] = [
  { key: "clasico", name: "Superclásico", title: "El clásico se vive en casa", subtitle: "Pizzas, empanadas y bebidas para ver el partido", foodTypes: ["pizzas", "empanadas", "bebidas", "cervezas"], dates: null },
  { key: "partido-local", name: "Partido del pueblo", title: "Hoy juega el pueblo", subtitle: "Combos para compartir con la hinchada", foodTypes: ["pizzas", "empanadas", "hamburguesas", "cervezas"], dates: null },
  { key: "san-valentin", name: "San Valentín", title: "Una noche para dos", subtitle: "Cenas, chocolates y postres", foodTypes: ["sushi", "pastas", "postres"], dates: fixed(2, 12, 2, 14), dailyFrom: "17:00", dailyTo: "23:59" },
  { key: "semana-santa", name: "Semana Santa", title: "Sabores de Semana Santa", subtitle: "Pescado, opciones sin carne y huevos de Pascua", foodTypes: ["saludable", "empanadas", "postres", "panaderia"], dates: holyWeek },
  { key: "9-de-julio", name: "9 de Julio", title: "Sabores de nuestra tierra", subtitle: "Locro, pastelitos y empanadas", foodTypes: ["empanadas", "panaderia"], dates: fixed(7, 9) },
  { key: "dia-del-amigo", name: "Día del Amigo", title: "Juntada con amigos", subtitle: "Pizzas, hamburguesas y helados", foodTypes: ["pizzas", "hamburguesas", "helados", "cervezas"], dates: fixed(7, 20) },
  { key: "navidad", name: "Navidad", title: "Compartí algo rico", subtitle: "Pan dulce, tortas y picadas", foodTypes: ["panaderia", "postres", "snacks"], dates: fixed(12, 20, 12, 25) },
  { key: "lluvia", name: "Día de lluvia", title: "Hoy no salgas de casa", subtitle: "Comidas calientes hasta tu puerta", foodTypes: ["pastas", "milanesas", "empanadas", "pizzas"], dates: null },
  { key: "calor", name: "Día de calor", title: "Refrescá tu día", subtitle: "Helados y bebidas frías", foodTypes: ["helados", "bebidas", "saludable"], dates: null },
  { key: "fiesta-local", name: "Fiesta del pueblo", title: "El pueblo está de fiesta", subtitle: "Comercios y productos que participan", foodTypes: [], dates: null },
];
