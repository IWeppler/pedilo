/** Preview by default. --apply updates and verifies; --verify only checks saved dashboards. */
import type { AnalyticsEventName } from "@pedilo/domain";

const property = (key: string, value: string | boolean) => ({ key, value, operator: "exact", type: "event" });
const event = (name: AnalyticsEventName, extra: Record<string, unknown> = {}) => ({ kind: "EventsNode", event: name, name, ...extra });
const trends = (series: unknown[], extra: Record<string, unknown> = {}) => ({ kind: "TrendsQuery", dateRange: { date_from: "-30d" }, interval: "week", series, ...extra });
const city = { breakdownFilter: { breakdown: "city_slug", breakdown_type: "event" } };
const funnelEvents: AnalyticsEventName[] = ["application_opened", "merchant_viewed", "product_added", "checkout_submitted", "order_placed", "order_delivered"];
const customerFunnel = (visualization: "steps" | "trends") => ({
  kind: "FunnelsQuery", dateRange: { date_from: "-30d" }, interval: "week",
  series: funnelEvents.map((name, index) => event(name, { properties: [property("app", index < 4 ? "customer" : "api")] })),
  funnelsFilter: {
    funnelVizType: visualization, funnelWindowInterval: 7, funnelWindowIntervalUnit: "day",
    funnelOrderType: "ordered", breakdownAttributionType: "last_touch",
  },
  ...city,
});

export const dashboards = [
  { name: "Pedilo · Clientes", insights: [
    { name: "Embudo por ciudad · apertura a entrega", query: customerFunnel("steps") },
    { name: "Conversión semanal del embudo por ciudad", query: customerFunnel("trends") },
    { name: "Clientes activos por semana y ciudad", query: trends([event("application_opened", { math: "dau", properties: [property("app", "customer")] })], city) },
    { name: "Pedidos completados por ciudad", query: trends([event("order_delivered", { math: "total" })], city) },
    { name: "Monto de pedidos completados (centavos)", query: trends([event("order_delivered", { math: "sum", math_property: "total_minor" })], city) },
    { name: "Ticket medio de pedidos completados (centavos)", query: trends([event("order_delivered", { math: "avg", math_property: "total_minor" })], city) },
    { name: "Pedidos perdidos por estado", query: trends([event("order_cancelled")], { breakdownFilter: { breakdown: "status", breakdown_type: "event" } }) },
    { name: "Checkout rechazado por motivo", query: trends([event("checkout_failed")], { breakdownFilter: { breakdown: "error_code", breakdown_type: "event" } }) },
  ] },
  { name: "Pedilo · Operación", insights: [
    ...(["minutes_acceptance", "minutes_preparation", "minutes_delivery"] as const).map((field) => ({
      name: `${field} · mediana y p95`,
      query: trends(["median", "p95"].map((math) => event("order_progressed", { math, math_property: field, properties: [property("scheduled", false)] })), city),
    })),
    { name: "Tiempo total de pedidos inmediatos · mediana y p95", query: trends(["median", "p95"].map((math) => event("order_progressed", {
      math, math_property: "minutes_since_placed", properties: [property("scheduled", false), { key: "status", value: ["DELIVERED", "PICKED_UP"], operator: "exact", type: "event" }],
    })), city) },
    { name: "Uso de repartidores por semana", query: trends([event("application_opened", { math: "dau", properties: [property("app", "courier")] }), event("courier_offer_accepted"), event("courier_offer_declined")]) },
    { name: "Cola del repartidor (segundos) · p95", query: trends([event("courier_delivery_status_changed", { math: "p95", math_property: "seconds_queued" })], city) },
    { name: "Uso de comercios por semana", query: trends([event("application_opened", { math: "dau", properties: [property("app", "merchant")] }), event("merchant_order_transitioned")]) },
  ] },
  { name: "Pedilo · Salud técnica", insights: [
    { name: "Requests y errores 5xx por semana", query: trends(["requests", "errors_5xx", "errors_4xx"].map((field) => event("api_health", { math: "sum", math_property: field }))) },
    { name: "Latencia media API (ms) por ruta", query: trends([
      event("api_health", { math: "sum", math_property: "duration_ms_sum" }), event("api_health", { math: "sum", math_property: "requests" }),
    ], { trendsFilter: { formula: "A / B" }, breakdownFilter: { breakdown: "route", breakdown_type: "event" } }) },
    { name: "Latencia máxima API (ms)", query: trends([event("api_health", { math: "max", math_property: "duration_ms_max" })]) },
    { name: "Errores de workers", query: trends([event("worker_run", { properties: [property("success", false)] })], { breakdownFilter: { breakdown: "worker", breakdown_type: "event" } }) },
  ] },
];

function contains(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return actual === expected;
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((value, index) => contains(actual[index], value));
  if (!actual || typeof actual !== "object") return false;
  return Object.entries(expected).every(([key, value]) => contains((actual as Record<string, unknown>)[key], value));
}

type SavedDashboard = { name: string; tiles: Array<{ deleted?: boolean; insight?: { name: string; deleted?: boolean; query: unknown } | null }> };
export function verifyDashboardQueries(saved: SavedDashboard, expected: typeof dashboards[number]): number {
  if (saved.name !== expected.name) throw new Error("El nombre del tablero no coincide.");
  for (const insight of expected.insights) {
    const name = `${expected.name} · ${insight.name}`;
    const tiles = saved.tiles.filter((tile) => !tile.deleted && tile.insight && !tile.insight.deleted && tile.insight.name === name);
    if (tiles.length !== 1) throw new Error(`Gráfico ausente o duplicado: ${name}`);
    if (!contains(tiles[0]!.insight!.query, { kind: "InsightVizNode", source: insight.query })) throw new Error(`La consulta guardada no coincide: ${name}`);
  }
  return expected.insights.length;
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (!apply && !process.argv.includes("--verify")) {
    console.log(JSON.stringify(dashboards, null, 2));
    return;
  }
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  const project = process.env.POSTHOG_PROJECT_ID;
  const host = new URL(process.env.POSTHOG_MANAGEMENT_HOST ?? "https://us.posthog.com");
  if (!key || !project || !/^\d+$/.test(project)) throw new Error("Faltan POSTHOG_PERSONAL_API_KEY y POSTHOG_PROJECT_ID numérico.");
  if (host.protocol !== "https:" || host.username || host.password) throw new Error("POSTHOG_MANAGEMENT_HOST debe usar HTTPS, sin credenciales en la URL.");
  const base = new URL(`/api/projects/${project}/`, host);
  async function api(path: string, method = "GET", body?: unknown) {
    const url = new URL(path, base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw new Error("Paginación fuera del proyecto esperado.");
    let response: Response | undefined;
    // Retry reads only. A disconnected POST may already have created a resource.
    const attempts = method === "GET" ? 3 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        response = await fetch(url, { method, headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000) });
        break;
      } catch (error) {
        if (attempt + 1 === attempts) {
          const code = (error as { cause?: { code?: string } }).cause?.code;
          throw new Error(`PostHog ${method} ${url.pathname}: conexión fallida${code ? ` (${code})` : ""}`);
        }
        console.warn(`Reintentando lectura de PostHog: ${url.pathname}`);
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
    if (!response) throw new Error("No se obtuvo respuesta de PostHog.");
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { detail?: string; code?: string } | null;
      // Only expose known scope names; provider errors must never print credentials or bodies.
      const scopes = typeof failure?.detail === "string" ? [...new Set(failure.detail.match(/\b(?:dashboard|insight|project|query):(?:read|write)\b/g) ?? [])] : [];
      throw new Error(`PostHog ${method} ${url.pathname}: HTTP ${response.status}${scopes.length ? `; permisos requeridos: ${scopes.join(", ")}` : ""}`);
    }
    return response.json();
  }
  type Item = { id: number; name: string; dashboards?: number[]; deleted?: boolean };
  async function list(path: string): Promise<Item[]> {
    const items: Item[] = [];
    let next: string | null = path;
    while (next) {
      const page = await api(next) as { results: Item[]; next: string | null };
      items.push(...page.results.filter((item) => !item.deleted));
      next = page.next;
    }
    return items;
  }
  const existingDashboards = await list("dashboards/?limit=100");
  const existingInsights = await list("insights/?limit=100");
  for (const definition of dashboards) {
    const matches = existingDashboards.filter((item) => item.name === definition.name);
    if (matches.length > 1) throw new Error(`Hay más de un tablero llamado ${definition.name}; revisalo antes de aplicar.`);
    if (!apply && !matches[0]) throw new Error(`Tablero no encontrado: ${definition.name}`);
    const dashboard = matches[0] ?? await api("dashboards/", "POST", { name: definition.name, description: "Analítica Pedilo 19.1–19.7. Admin excluido. Importes en centavos; métricas sujetas a la preferencia de uso." }) as Item;
    if (apply) {
    for (const insight of definition.insights) {
      const name = `${definition.name} · ${insight.name}`;
      const matches = existingInsights.filter((item) => item.name === name);
      if (matches.length > 1) throw new Error(`Hay más de un insight llamado ${name}.`);
      const existing = matches[0];
      await api(existing ? `insights/${existing.id}/` : "insights/", existing ? "PATCH" : "POST", {
        name, saved: true, dashboards: [...new Set([...(existing?.dashboards ?? []), dashboard.id])], query: { kind: "InsightVizNode", source: insight.query },
      });
    }
    }
    const saved = await api(`dashboards/${dashboard.id}/`) as SavedDashboard;
    const charts = verifyDashboardQueries(saved, definition);
    console.log(`Tablero verificado: ${definition.name} (${dashboard.id}), ${charts} gráficos. ${host.origin}/project/${project}/dashboard/${dashboard.id}`);
  }
}

// This module is also imported by the configuration tests.
if (process.argv[1]?.replaceAll("\\", "/").endsWith("/posthog-dashboards.ts")) {
  await main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "No se pudo configurar PostHog"); process.exitCode = 1; });
}
