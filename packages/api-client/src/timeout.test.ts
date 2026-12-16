import { describe, expect, it } from "vitest";

import { fetchWithTimeout } from "./timeout";

describe("fetchWithTimeout", () => {
  it("corta un pedido que no responde", async () => {
    const hung = (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("cortado"))));
    await expect(fetchWithTimeout(20, hung)("https://api.test")).rejects.toThrow("cortado");
  });

  it("no toca los que responden a tiempo", async () => {
    let signal: AbortSignal | null | undefined;
    const res = await fetchWithTimeout(20, async (_input, init) => {
      signal = init?.signal;
      return new Response("ok");
    })("https://api.test");
    expect(await res.text()).toBe("ok");
    await new Promise((r) => setTimeout(r, 40));
    expect(signal?.aborted).toBe(false);
  });

  it("respeta que lo cancele quien lo pidió", async () => {
    const caller = new AbortController();
    const pending = fetchWithTimeout(10_000, (_input, init) => new Promise((_r, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("cancelado")))))(
      "https://api.test",
      { signal: caller.signal },
    );
    caller.abort();
    await expect(pending).rejects.toThrow("cancelado");
  });
});
