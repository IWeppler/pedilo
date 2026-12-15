/**
 * Chat del pedido (ADR 0058): dos conversaciones separadas, cliente ↔ comercio y cliente ↔
 * repartidor. Solo texto y respuestas rápidas. Los datos de contacto se ocultan: el trato queda
 * dentro de Pedilo y nadie publica su teléfono (control de fugas, ADR 0038).
 */

export const ChatThread = { MERCHANT: "MERCHANT", COURIER: "COURIER" } as const;
export type ChatThread = (typeof ChatThread)[keyof typeof ChatThread];

export const ChatRole = { CUSTOMER: "CUSTOMER", MERCHANT: "MERCHANT", COURIER: "COURIER" } as const;
export type ChatRole = (typeof ChatRole)[keyof typeof ChatRole];

export const CHAT_MAX_LENGTH = 500;
/** Lo que queda en lugar de un teléfono, un mail o un link. */
export const CHAT_HIDDEN = "[dato oculto]";

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[a-z]{2,}/giu;
const URL = /\b(?:https?:\/\/|www\.)\S+/gi;
// Dominios sueltos: wa.me/…, algo.com, tienda.com.ar, bit.ly/…
const DOMAIN = /\b[a-z0-9-]+\.(?:com|net|org|ar|me|ly|link|app|io|shop|store|site)(?:\.[a-z]{2})?(?:\/\S*)?/gi;
// 7 o más dígitos, con espacios, puntos, guiones o paréntesis entre medio: 3482 15-123456, +54 9 …
const PHONE = /\+?\d(?:[\s\-.()]{0,2}\d){6,}/g;
// Usuarios de redes: @pedilo.ar (no un mail, que ya se tapó antes).
const HANDLE = /(^|[\s(])@[\p{L}\p{N}._]{3,}/gu;

/** Qué tipo de dato se tapó (ADR 0077): se guarda esto, nunca el dato. */
export const ContactKind = { PHONE: "PHONE", EMAIL: "EMAIL", LINK: "LINK", HANDLE: "HANDLE" } as const;
export type ContactKind = (typeof ContactKind)[keyof typeof ContactKind];

/**
 * Oculta teléfonos, mails, links y usuarios de redes. `hidden` = se tapó algo; `kinds` = qué tipos
 * de dato, sin repetir, en un orden fijo.
 */
export function hideContactData(text: string): { text: string; hidden: boolean; kinds: ContactKind[] } {
  const found = new Set<ContactKind>();
  const tap = (re: RegExp, kind: ContactKind, keepPrefix = false) => {
    text = text.replace(re, (...m: string[]) => {
      found.add(kind);
      return keepPrefix ? `${m[1]}${CHAT_HIDDEN}` : CHAT_HIDDEN;
    });
  };
  tap(EMAIL, ContactKind.EMAIL);
  tap(URL, ContactKind.LINK);
  tap(DOMAIN, ContactKind.LINK);
  tap(PHONE, ContactKind.PHONE);
  tap(HANDLE, ContactKind.HANDLE, true);
  const kinds = Object.values(ContactKind).filter((k) => found.has(k));
  return { text, hidden: kinds.length > 0, kinds };
}

/** Respuestas de un toque según quién escribe y a quién. */
export const CHAT_QUICK_REPLIES: Record<"CUSTOMER_TO_MERCHANT" | "CUSTOMER_TO_COURIER" | "MERCHANT" | "COURIER", string[]> = {
  CUSTOMER_TO_MERCHANT: ["¿Cuánto falta?", "¿Pueden mandar cubiertos?", "¡Gracias!"],
  CUSTOMER_TO_COURIER: ["Ya bajo", "Tocá el timbre", "Estoy en la puerta", "¡Gracias!"],
  MERCHANT: ["Ya sale tu pedido", "Se demora unos 10 minutos", "Nos falta un producto, ¿lo cambiamos?", "¡Gracias por tu pedido!"],
  COURIER: ["Estoy en la puerta", "Llego en 5 minutos", "No encuentro la dirección", "Estoy esperando el pedido en el local"],
};
