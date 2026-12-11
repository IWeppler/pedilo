import type { AnalyticsEvents } from "@pedilo/domain";
import type { FastifyInstance } from "fastify";
import { analyticsEnabled, track } from "./analytics";

/** One aggregate per route/minute. No URLs, queries, tokens, bodies, user ids or admin routes. */
export function installAnalyticsHealth(app: FastifyInstance, intervalMs = 60_000): () => void {
  const counters = new Map<string, AnalyticsEvents["api_health"]>();
  app.addHook("onResponse", async (request, reply) => {
    if (!analyticsEnabled()) return;
    const route = request.routeOptions.url;
    if (!route || !/^\/v1\/(public\/|customer\/|courier\/|merchants(?:\/|$))/.test(route)) return;
    const key = `${request.method} ${route}`;
    const entry = counters.get(key) ?? { route, method: request.method, requests: 0, errors_5xx: 0, errors_4xx: 0, duration_ms_sum: 0, duration_ms_max: 0 };
    entry.requests++;
    if (reply.statusCode >= 500) entry.errors_5xx++;
    else if (reply.statusCode >= 400) entry.errors_4xx++;
    entry.duration_ms_sum += reply.elapsedTime;
    entry.duration_ms_max = Math.max(entry.duration_ms_max, reply.elapsedTime);
    counters.set(key, entry);
  });
  const flush = () => {
    for (const entry of counters.values()) track("system:api", "api_health", entry);
    counters.clear();
  };
  const timer = setInterval(flush, intervalMs);
  timer.unref();
  app.addHook("onClose", async () => { clearInterval(timer); flush(); });
  return flush;
}
