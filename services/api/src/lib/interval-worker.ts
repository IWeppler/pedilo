import * as Sentry from "@sentry/node";
import type { FastifyBaseLogger } from "fastify";
import { track } from "./analytics";

/**
 * Corre `run` cada `intervalMs` dentro del proceso de la API, sin ejecuciones superpuestas.
 * `run` devuelve cuántos elementos procesó: si procesó algo, vuelve a correr enseguida hasta
 * vaciar lo pendiente. Los errores se registran y se reintenta en el próximo ciclo.
 * Durable siempre que el estado viva en la base (ADR 0008).
 */
export function startIntervalWorker(opts: {
  name: string;
  intervalMs: number;
  log: FastifyBaseLogger;
  run: () => Promise<number>;
}): { stop: () => Promise<void> } {
  const { name, intervalMs, log, run } = opts;
  if (intervalMs <= 0) {
    log.info({ worker: name }, "worker desactivado");
    return { stop: async () => {} };
  }

  let running: Promise<void> | null = null;
  let stopped = false;
  let lastAnalyticsAt = 0;

  const sweep = async () => {
    const startedAt = performance.now();
    let total = 0;
    let success = false;
    try {
      for (let n = await run(); n > 0 && !stopped; n = await run()) total += n;
      success = true;
      if (total > 0) log.info({ worker: name, processed: total }, "worker procesó elementos");
    } catch (err) {
      log.error({ err, worker: name }, "falló el worker; se reintenta en el próximo ciclo");
      Sentry.captureException(err, { tags: { worker: name } });
    } finally {
      // Empty successful sweeps are heartbeats, at most once every five minutes per worker.
      if (!success || total > 0 || Date.now() - lastAnalyticsAt >= 5 * 60_000) {
        lastAnalyticsAt = Date.now();
        track("system:api", "worker_run", { worker: name, success, duration_ms: Math.round(performance.now() - startedAt), processed: total });
      }
    }
  };

  const tick = () => {
    if (stopped || running) return;
    running = sweep().finally(() => {
      running = null;
    });
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
