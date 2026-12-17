import { sql } from "drizzle-orm";

import type { DbOrTx } from "../db/client";

/**
 * Actualizaciones en vivo (SSE, ADR 0059). Los cambios se avisan con `pg_notify` dentro de la misma
 * transacción: Postgres los entrega recién al confirmarse, y a todas las máquinas de la API. Cada
 * máquina escucha el canal y reparte el aviso a las conexiones abiertas de ese tema.
 *
 * El evento es solo un «algo cambió»: el cliente vuelve a pedir el dato por la API de siempre, con
 * sus permisos de siempre. Así no se duplican reglas de visibilidad en el canal en vivo.
 */
export const LIVE_CHANNEL = "pedilo_live";

export type LiveTopic = `merchant:${string}` | `order:${string}` | `courier:${string}`;

export type LiveEvent =
  /** Tablero del comercio: pedidos o envíos nuevos o que cambiaron. */
  | { type: "orders"; orderId?: string }
  /** Seguimiento del cliente: estado, hora de llegada, repartidor o su ubicación. */
  | { type: "order"; orderId: string }
  /** Chat del pedido (ADR 0058). */
  | { type: "chat"; orderId: string; thread: "MERCHANT" | "COURIER"; deliveryId?: string }
  /** App del repartidor: sus envíos o las ofertas. */
  | { type: "deliveries" }
  | { type: "offers" };

export interface LiveMessage {
  topic: LiveTopic;
  event: LiveEvent;
}

/** Avisa al confirmarse la transacción (o ya, fuera de una). */
export async function publishLive(tx: DbOrTx, ...messages: LiveMessage[]): Promise<void> {
  if (messages.length === 0) return;
  // Todos en una consulta: una oferta avisa a cada repartidor de la ciudad.
  const payloads = JSON.stringify(messages.map((m) => JSON.stringify(m)));
  await tx.execute(sql`select pg_notify(${LIVE_CHANNEL}, payload) from jsonb_array_elements_text(${payloads}::jsonb) as payload`);
}

/** Cómo escucha cada driver: postgres.js en dev y prod, PGlite en los tests. */
export type ListenFn = (channel: string, onPayload: (payload: string) => void) => Promise<() => Promise<void>>;

export interface LiveHub {
  /** Se suscribe a un tema; devuelve cómo darse de baja. */
  subscribe(topic: LiveTopic, onEvent: (event: LiveEvent) => void): () => void;
  /** Conexiones abiertas (para logs y tests). */
  connections(): number;
  close(): Promise<void>;
}

export async function createLiveHub(listen: ListenFn, log: (msg: string) => void = () => {}): Promise<LiveHub> {
  const topics = new Map<LiveTopic, Set<(event: LiveEvent) => void>>();
  const unlisten = await listen(LIVE_CHANNEL, (payload) => {
    let message: LiveMessage;
    try {
      message = JSON.parse(payload) as LiveMessage;
    } catch {
      log(`Aviso en vivo ilegible: ${payload.slice(0, 120)}`);
      return;
    }
    for (const fn of topics.get(message.topic) ?? []) {
      try {
        fn(message.event);
      } catch {
        // Una conexión rota no frena a las demás; la limpia su propio cierre.
      }
    }
  });
  return {
    subscribe(topic, onEvent) {
      let set = topics.get(topic);
      if (!set) topics.set(topic, (set = new Set()));
      set.add(onEvent);
      return () => {
        set.delete(onEvent);
        if (set.size === 0) topics.delete(topic);
      };
    },
    connections: () => [...topics.values()].reduce((n, s) => n + s.size, 0),
    close: unlisten,
  };
}
