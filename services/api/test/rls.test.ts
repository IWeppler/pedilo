import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { createTestContext, type TestContext } from "./helpers";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());

// Supabase puede exponer el esquema `public` con la clave pública: sin RLS, la tabla se lee desde afuera.
// Si falla con una tabla nueva, agregá `ALTER TABLE … ENABLE ROW LEVEL SECURITY` a su migración.
it("todas las tablas tienen RLS activado", async () => {
  const res = await ctx.db.execute(
    sql`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity order by relname`,
  );
  const rows = (Array.isArray(res) ? res : (res as unknown as { rows: unknown[] }).rows) as Array<{ relname: string }>;
  expect(rows.map((r) => r.relname)).toEqual([]);
});
