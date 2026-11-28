import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { users } from "../src/db/schema";
import { bearer, createTestContext, type TestContext } from "./helpers";

/** Borrar el acceso en Supabase Auth, con un borrado falso que se puede hacer fallar. */
let ctx: TestContext;
const deleted: string[] = [];
let failNext = false;

beforeAll(async () => {
  ctx = await createTestContext(
    {},
    {
      accountDeletion: {
        authInSupabase: true,
        deleteAuthUser: async (userId) => {
          if (failNext) {
            failNext = false;
            throw new Error("Supabase caído");
          }
          deleted.push(userId);
        },
      },
    },
  );
});
afterAll(() => ctx.close());

const deleteMe = (token: string) => ctx.app.inject({ method: "DELETE", url: "/v1/customer/me", headers: bearer(token) });

describe("eliminar la cuenta con Supabase Auth", () => {
  it("borra el usuario en la base y después en Supabase", async () => {
    const { token, userId } = await ctx.tokenFor();
    expect((await deleteMe(token)).statusCode).toBe(204);
    expect(deleted).toContain(userId);
    expect(await ctx.db.select().from(users).where(eq(users.id, userId))).toEqual([]);
  });

  it("si Supabase falla responde 503 y se puede reintentar", async () => {
    const { token, userId } = await ctx.tokenFor();
    failNext = true;
    const res = await deleteMe(token);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.details.reason).toBe("AUTH_DELETE_FAILED");
    expect(deleted).not.toContain(userId);

    expect((await deleteMe(token)).statusCode).toBe(204);
    expect(deleted).toContain(userId);
  });
});

describe("eliminar la cuenta sin la clave de Supabase", () => {
  it("responde 503 sin tocar nada", async () => {
    const noKey = await createTestContext({}, { accountDeletion: { authInSupabase: true, deleteAuthUser: null } });
    const { token, userId } = await noKey.tokenFor();
    await noKey.db.insert(users).values({ id: userId });
    const res = await noKey.app.inject({ method: "DELETE", url: "/v1/customer/me", headers: bearer(token) });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.details.reason).toBe("ACCOUNT_DELETION_UNAVAILABLE");
    expect(await noKey.db.select().from(users).where(eq(users.id, userId))).toHaveLength(1);
    await noKey.close();
  });
});
