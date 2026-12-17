import type { InterestContact } from "@pedilo/api-client";
import {
  AVAILABILITY_LABELS,
  INTEREST_CATEGORY_LABELS,
  localArgentinePhone,
  MERCHANT_DELIVERY_LABELS,
  ORDER_FREQUENCY_LABELS,
  VEHICLE_LABELS,
  WEEKLY_ORDERS_LABELS,
  WOULD_USE_LABELS,
} from "@pedilo/domain";

export type Person = InterestContact;

export const contactText = ({ phone, email }: Person) => (phone ? localArgentinePhone(phone) : (email ?? ""));

/** Del comercio interesa primero el local; de los demás, la persona. */
export function names(p: Person): { title: string; owner: string | null } {
  const business = "businessName" in p.answers ? p.answers.businessName : null;
  return { title: business ?? p.name ?? contactText(p), owner: business ? p.name : null };
}

const list = <K extends string>(labels: Record<K, string>, keys: K[]) => keys.map((k) => labels[k]).join(", ") || "—";

/** Lo que contestó en el formulario. */
export function facts(a: Person["answers"]): [label: string, value: string][] {
  if ("wouldUse" in a) {
    return [
      ["¿Pediría?", WOULD_USE_LABELS[a.wouldUse]],
      ["Hoy pide", ORDER_FREQUENCY_LABELS[a.orderFrequency]],
      ["Le interesa", list(INTEREST_CATEGORY_LABELS, a.categories)],
    ];
  }
  if ("businessName" in a) {
    return [
      ["Rubro", INTEREST_CATEGORY_LABELS[a.category]],
      ["¿Hace envíos?", MERCHANT_DELIVERY_LABELS[a.delivery]],
      ["Pedidos por semana", WEEKLY_ORDERS_LABELS[a.weeklyOrders]],
    ];
  }
  return [
    ["Vehículo", VEHICLE_LABELS[a.vehicle]],
    ["Puede", list(AVAILABILITY_LABELS, a.availability)],
  ];
}
