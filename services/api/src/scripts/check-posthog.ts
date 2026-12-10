import { randomUUID } from "node:crypto";
import type { AnalyticsEvents } from "@pedilo/domain";
import { PostHog } from "posthog-node";
import { loadConfig } from "../config";

const { analytics } = loadConfig();
if (!analytics) throw new Error("PostHog no está configurado: faltan POSTHOG_API_KEY y POSTHOG_HOST.");

const responses: Array<{ status: number; accepted: boolean }> = [];
const client = new PostHog(analytics.apiKey, {
  host: analytics.host, disableGeoip: true, flushInterval: 0, fetchRetryCount: 0, requestTimeout: 15_000,
  fetch: async (url, options) => {
    const response = await fetch(url, options as RequestInit);
    const path = new URL(url).pathname.replace(/\/$/, "");
    if (path === "/batch" || path === "/i/v1/analytics/events") {
      const body = await response.clone().json().catch(() => null) as { status?: number } | null;
      responses.push({ status: response.status, accepted: response.ok && body?.status !== 0 });
    }
    return response;
  },
});
const properties: AnalyticsEvents["analytics_integration_checked"] = {
  environment: "development", integration: "api", validation_id: randomUUID(),
};
try {
  await client.captureImmediate({
    distinctId: "system:posthog-configuration-check",
    event: "analytics_integration_checked",
    properties: { ...properties, app: "api", $geoip_disable: true },
    options: { process_person_profile: false },
  });
  if (!responses.some((response) => response.accepted)) throw new Error("PostHog no confirmó la recepción.");
  console.log(JSON.stringify({ event: "analytics_integration_checked", validation_id: properties.validation_id, responses }));
} catch {
  // Never log SDK errors: provider errors can include request credentials.
  console.error(JSON.stringify({ error: "No se pudo confirmar la recepción del evento en PostHog.", responses }));
  process.exitCode = 1;
} finally {
  await client.shutdown().catch(() => undefined);
}
