import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cities, users } from "../src/db/schema";
import { forEachConcurrent } from "../src/lib/for-each-concurrent";
import { bearer, createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({ shortCache: true });
});
afterAll(() => ctx.close());

const get = (url: string, token?: string) => ctx.app.inject({ method: "GET", url, headers: token ? bearer(token) : {} });

describe("respuestas recordadas unos segundos (ADR 0095)", () => {
  it("las públicas se comparten: un cambio no se ve enseguida", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => get("/v1/cities")));
    expect(all.every((r) => r.statusCode === 200 && r.body === all[0]!.body)).toBe(true);
    expect(all[0]!.headers["content-type"]).toMatch(/application\/json/);

    await ctx.db.insert(cities).values({ name: "Ciudad nueva", province: "Santa Fe", slug: "ciudad-nueva", active: true });
    expect((await get("/v1/cities")).body).toBe(all[0]!.body);
    // Otra dirección se calcula aparte.
    expect((await get("/v1/cities?x=1")).body).toContain("Ciudad nueva");
  });

  it("un error no se recuerda", async () => {
    expect((await get("/v1/public/merchants/no-existe")).statusCode).toBe(404);
    expect((await get("/v1/public/merchants/no-existe")).statusCode).toBe(404);
  });

  it("al usuario también, y nunca se mezcla con otro", async () => {
    const [a, b] = [await ctx.tokenFor(), await ctx.tokenFor()];
    const me = async (token: string) => (await get("/v1/me", token)).json();
    expect((await me(a.token)).id).toBe(a.userId);
    expect((await me(b.token)).id).toBe(b.userId);
    await ctx.db.update(users).set({ status: "SUSPENDED" }).where(eq(users.id, a.userId));
    // Todavía recordado: la suspensión tarda unos segundos en notarse.
    expect((await get("/v1/me", a.token)).statusCode).toBe(200);
    expect((await get("/v1/me", "token-falso")).statusCode).toBe(401);
    expect((await get("/v1/me", "token-falso")).statusCode).toBe(401);
  });
});

describe("forEachConcurrent", () => {
  it("respeta el máximo, termina todos y avisa del error", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    const run = forEachConcurrent([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (n === 2) throw new Error("falló el 2");
      done.push(n);
    });
    await expect(run).rejects.toThrow("falló el 2");
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 3, 4, 5, 6, 7]);
  });
});
