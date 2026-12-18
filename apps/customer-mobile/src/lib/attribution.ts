import { kv } from "./storage";

/**
 * Origen del pedido (ADR 0050): el último banner, oferta o campaña (ADR 0104) de la home que tocó el cliente. Si pide
 * en ese mismo comercio dentro de las 24 h, el pedido lo lleva; así se sabe cuántos pedidos trae
 * cada uno. Se guarda en el teléfono para que sobreviva si la app se cierra. Todo es best effort:
 * si falla, el pedido sale sin origen.
 */

export type SourceKind = "BANNER" | "OFFER" | "CAMPAIGN";

interface Touch {
  kind: SourceKind;
  id: string;
  merchantSlug: string;
  at: number;
}

const KEY = "pedilo.order-source";
const WINDOW_MS = 24 * 60 * 60 * 1000;

/** El cliente tocó un banner o una oferta: reemplaza al toque anterior. */
export function rememberSource(kind: SourceKind, id: string, merchantSlug: string) {
  const touch: Touch = { kind, id, merchantSlug, at: Date.now() };
  kv.set(KEY, JSON.stringify(touch)).catch(() => undefined);
}

/** El origen para un pedido en este comercio, si lo hay y no venció. */
export async function sourceFor(merchantSlug: string): Promise<{ kind: SourceKind; id: string } | undefined> {
  try {
    const raw = await kv.get(KEY);
    if (!raw) return undefined;
    const touch = JSON.parse(raw) as Touch;
    if (touch.merchantSlug !== merchantSlug || Date.now() - touch.at > WINDOW_MS) return undefined;
    return { kind: touch.kind, id: touch.id };
  } catch {
    return undefined;
  }
}

/** Ya se usó en un pedido: cuenta una sola vez. */
export function forgetSource() {
  kv.remove(KEY).catch(() => undefined);
}
