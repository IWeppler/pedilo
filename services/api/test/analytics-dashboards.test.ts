import { describe, expect, it } from "vitest";
import { dashboards, verifyDashboardQueries } from "../src/scripts/posthog-dashboards";

describe("PostHog dashboard definitions", () => {
  it("covers the client funnel, operations and technical health without admin", () => {
    expect(dashboards).toHaveLength(3);
    const serialized = JSON.stringify(dashboards);
    expect(serialized).not.toContain('"admin"');
    for (const event of ["application_opened", "merchant_viewed", "product_added", "checkout_submitted", "order_placed", "order_delivered", "order_progressed", "api_health", "worker_run"]) {
      expect(serialized).toContain(`"${event}"`);
    }
    const names = dashboards.flatMap((dashboard) => dashboard.insights.map((insight) => `${dashboard.name} · ${insight.name}`));
    expect(new Set(names).size).toBe(names.length);
  });
  it("joins customer and server steps and segments the same funnel by city", () => {
    const funnel = dashboards[0]!.insights[0]!.query as unknown as { series: Array<{ event: string; properties: Array<{ key: string; value: string }> }>; breakdownFilter: { breakdown: string } };
    expect(funnel.series.map((step) => step.properties[0]!.value)).toEqual(["customer", "customer", "customer", "customer", "api", "api"]);
    expect(funnel.series[5]!.event).toBe("order_delivered");
    expect(funnel.breakdownFilter.breakdown).toBe("city_slug");
  });
  it("uses summed request counters to calculate latency instead of averaging route buckets", () => {
    const latency = dashboards[2]!.insights.find((insight) => insight.name.startsWith("Latencia media"))!;
    expect(latency.query).toMatchObject({ trendsFilter: { formula: "A / B" }, series: [
      { math: "sum", math_property: "duration_ms_sum" }, { math: "sum", math_property: "requests" },
    ] });
  });
  it("compares the same city funnel over weekly cohorts with a separate seven-day conversion window", () => {
    const steps = dashboards[0]!.insights[0]!.query;
    const weekly = dashboards[0]!.insights.find((insight) => insight.name === "Conversión semanal del embudo por ciudad")!.query;
    expect(weekly).toMatchObject({
      kind: "FunnelsQuery", interval: "week", series: steps.series,
      breakdownFilter: { breakdown: "city_slug", breakdown_type: "event" },
      funnelsFilter: { funnelVizType: "trends", funnelWindowInterval: 7, funnelWindowIntervalUnit: "day", breakdownAttributionType: "last_touch" },
    });
    expect(steps).toMatchObject({ funnelsFilter: { funnelVizType: "steps" } });
  });
  it("verifies persisted queries and rejects a weekly view saved with daily granularity", () => {
    const expected = dashboards[0]!;
    const saved = { name: expected.name, tiles: expected.insights.map((insight) => ({ insight: { name: `${expected.name} · ${insight.name}`, query: { kind: "InsightVizNode", source: structuredClone(insight.query) } } })) };
    expect(verifyDashboardQueries(saved, expected)).toBe(expected.insights.length);
    saved.tiles[1]!.insight.query.source.interval = "day";
    expect(() => verifyDashboardQueries(saved, expected)).toThrow("La consulta guardada no coincide");
  });
  it("rejects an absent or duplicated saved funnel instead of reporting success", () => {
    const expected = dashboards[0]!;
    expect(() => verifyDashboardQueries({ name: expected.name, tiles: [] }, expected)).toThrow("Gráfico ausente o duplicado");
    const first = expected.insights[0]!;
    const tile = { insight: { name: `${expected.name} · ${first.name}`, query: { kind: "InsightVizNode", source: first.query } } };
    expect(() => verifyDashboardQueries({ name: expected.name, tiles: [tile, tile] }, expected)).toThrow("Gráfico ausente o duplicado");
  });
});
