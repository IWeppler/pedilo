import type { FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";

declare module "fastify" {
  interface FastifyContextConfig {
    /** Segundos que se comparte la respuesta entre todos (ADR 0095). Solo GET públicos, iguales para cualquiera. */
    cacheSeconds?: number;
  }
  interface FastifyRequest {
    cacheRefresh: { key: string; done: () => void } | null;
  }
}

interface Entry {
  body: string | null;
  at: number;
  refreshing: Promise<void> | null;
}

/** Pasado el plazo, mientras uno la actualiza, los demás reciben la anterior hasta este tiempo más. */
const STALE_MS = 20_000;
/** Las direcciones las escribe cualquiera: con un tope, no llenan la memoria. */
const MAX_ENTRIES = 500;
const MAX_WAIT_MS = 10_000;

/**
 * Comparte por unos segundos la respuesta de las rutas públicas con `config.cacheSeconds`. Al abrir
 * la app todos piden lo mismo: sin esto, cada persona repite las mismas consultas. Guarda el JSON ya
 * armado, en memoria de cada máquina, y solo si la respuesta fue 200.
 */
export const publicCache = fp(async (app) => {
  const entries = new Map<string, Entry>();
  app.decorateRequest("cacheRefresh", null);

  const send = (reply: FastifyReply, body: string) => reply.type("application/json; charset=utf-8").send(body);
  const release = (request: FastifyRequest) => {
    const refresh = request.cacheRefresh;
    if (!refresh) return;
    request.cacheRefresh = null;
    const entry = entries.get(refresh.key);
    if (entry) {
      entry.refreshing = null;
      if (entry.body === null) entries.delete(refresh.key);
    }
    refresh.done();
  };

  app.addHook("preHandler", async (request, reply) => {
    const ttl = (request.routeOptions.config.cacheSeconds ?? 0) * 1000;
    if (!ttl) return;
    const key = request.url;
    const age = (e: Entry) => Date.now() - e.at;
    let entry = entries.get(key);
    if (entry?.body && age(entry) < ttl) return send(reply, entry.body);
    if (entry?.refreshing) {
      if (entry.body && age(entry) < ttl + STALE_MS) return send(reply, entry.body);
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([entry.refreshing, new Promise((resolve) => (timer = setTimeout(resolve, MAX_WAIT_MS)))]);
      clearTimeout(timer);
      entry = entries.get(key);
      if (entry?.body && age(entry) < ttl) return send(reply, entry.body);
      // El que la calculaba falló: este pedido la calcula por su cuenta.
      return;
    }
    if (!entry) {
      if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
      entries.set(key, (entry = { body: null, at: 0, refreshing: null }));
    }
    let done = () => {};
    entry.refreshing = new Promise<void>((resolve) => (done = resolve));
    request.cacheRefresh = { key, done };
  });

  app.addHook("onSend", async (request, reply, payload) => {
    if (request.cacheRefresh && reply.statusCode === 200 && typeof payload === "string") {
      const entry = entries.get(request.cacheRefresh.key);
      if (entry) {
        entry.body = payload;
        entry.at = Date.now();
      }
    }
    release(request);
  });
  app.addHook("onResponse", async (request) => release(request));
});
