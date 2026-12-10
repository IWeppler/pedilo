import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installAnalyticsHealth } from "../src/lib/analytics-health";
import { setAnalyticsSink, track } from "../src/lib/analytics";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(async () => { await ctx.close(); setAnalyticsSink(null); });

describe("usage preferences", () => {
  it("requires authentication and rejects admin as an analytics app", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/v1/me/analytics/courier" })).statusCode).toBe(401);
    const { token } = await ctx.tokenFor();
    expect((await ctx.app.inject({ method: "PUT", url: "/v1/me/analytics/admin", headers: bearer(token), payload: { optOut: true } })).statusCode).toBe(400);
  });
  it("persists each account's preference separately for courier and merchant", async () => {
    const a = await ctx.tokenFor();
    const b = await ctx.tokenFor();
    const get = (token: string, app: string) => ctx.app.inject({ method: "GET", url: `/v1/me/analytics/${app}`, headers: bearer(token) });
    expect((await get(a.token, "courier")).json()).toEqual({ optOut: false });
    const saved = await ctx.app.inject({ method: "PUT", url: "/v1/me/analytics/courier", headers: bearer(a.token), payload: { optOut: true, userId: b.userId } });
    expect(saved.statusCode).toBe(200);
    expect((await get(a.token, "courier")).json()).toEqual({ optOut: true });
    expect((await get(a.token, "merchant")).json()).toEqual({ optOut: false });
    expect((await get(b.token, "courier")).json()).toEqual({ optOut: false });
    expect((await ctx.app.inject({ method: "PUT", url: "/v1/me/analytics/courier", headers: bearer(a.token), payload: { optOut: false } })).statusCode).toBe(200);
    expect((await get(a.token, "courier")).json()).toEqual({ optOut: false });
  });
});

describe("technical health", () => {
  it("aggregates template routes and errors, excludes admin and does not collect request data", async () => {
    const captured: Parameters<NonNullable<Parameters<typeof setAnalyticsSink>[0]>["capture"]>[0][] = [];
    setAnalyticsSink({ capture: (event) => { captured.push(event); }, shutdown: async () => {} });
    const app = Fastify();
    const flush = installAnalyticsHealth(app);
    app.get("/v1/public/merchants/:slug", async (_req, reply) => reply.code(503).send());
    app.get("/v1/admin/reports", async () => ({}));
    await app.inject("/v1/public/merchants/private-name?token=secret");
    await app.inject("/v1/public/merchants/another-name");
    await app.inject("/v1/admin/reports");
    flush();
    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatchObject({ distinctId: "system:api", event: "api_health", properties: { route: "/v1/public/merchants/:slug", requests: 2, errors_5xx: 2, app: "api", $geoip_disable: true } });
    expect(JSON.stringify(captured)).not.toMatch(/private-name|secret|another-name|admin/);
    await app.close();
    setAnalyticsSink(null);
  });
  it("a failing analytics provider cannot fail a business operation", () => {
    setAnalyticsSink({ capture: () => { throw new Error("provider down"); }, shutdown: async () => {} });
    expect(() => track("system:api", "worker_run", { worker: "test", success: true, processed: 0, duration_ms: 1 })).not.toThrow();
    setAnalyticsSink(null);
  });
});
