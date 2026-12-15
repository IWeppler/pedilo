import { describe, expect, it, vi } from "vitest";

import { CONNECTION_LOST_MESSAGE, createRefreshGate, fetchRetryingReads, isConnectionError, withConnection } from "./live-board";

describe("createRefreshGate", () => {
  it("recarga solo cuando la versión cambió", () => {
    const gate = createRefreshGate();
    expect(gate.seen("v1")).toBe(false);
    expect(gate.seen("v1")).toBe(false);
    expect(gate.seen("v2")).toBe(true);
  });

  it("no recarga por el cambio que acaba de hacer este mismo panel", () => {
    const gate = createRefreshGate();
    gate.seen("v1");
    gate.begin();
    expect(gate.seen("v2")).toBe(false);
    expect(gate.end("v2")).toBe(false);
    expect(gate.seen("v2")).toBe(false);
  });

  it("recarga si mientras tanto cambió otra cosa", () => {
    const gate = createRefreshGate();
    gate.seen("v1");
    gate.begin();
    gate.seen("v3");
    expect(gate.end("v2")).toBe(true);
  });

  it("si la acción no dice su versión, el cambio visto se recarga al terminar", () => {
    const gate = createRefreshGate();
    gate.seen("v1");
    gate.begin();
    gate.seen("v2");
    expect(gate.end(undefined)).toBe(true);
  });

  it("con varias acciones juntas decide al terminar la última", () => {
    const gate = createRefreshGate();
    gate.seen("v1");
    gate.begin();
    gate.begin();
    gate.seen("v3");
    expect(gate.end("v2")).toBe(false);
    expect(gate.end("v3")).toBe(false);
  });
});

describe("withConnection", () => {
  it("un corte de red se convierte en un mensaje y no rompe la pantalla", async () => {
    const result = await withConnection(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(result).toEqual({ message: CONNECTION_LOST_MESSAGE });
  });

  it("devuelve el resultado cuando anda", async () => {
    expect(await withConnection(async () => ({ saved: true }))).toEqual({ saved: true });
  });

  it("los demás errores siguen su camino (redirección al login, errores del servidor)", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login" });
    await expect(withConnection(() => Promise.reject(redirect))).rejects.toBe(redirect);
    expect(isConnectionError(Object.assign(new TypeError("x"), { digest: "123" }))).toBe(false);
  });
});

describe("fetchRetryingReads", () => {
  const flaky = () => vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValue(new Response("ok"));

  it("una lectura que se corta se pide una vez más", async () => {
    const base = flaky();
    const res = await fetchRetryingReads(base)(new Request("http://api.test/orders"));
    expect(await res.text()).toBe("ok");
    expect(base).toHaveBeenCalledTimes(2);
  });

  it("un cambio nunca se repite: podría quedar hecho dos veces", async () => {
    const base = flaky();
    await expect(fetchRetryingReads(base)(new Request("http://api.test/pagos", { method: "POST" }))).rejects.toThrow("fetch failed");
    expect(base).toHaveBeenCalledTimes(1);
  });
});
