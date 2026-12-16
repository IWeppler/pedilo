import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMemory } from "./remember";

describe("createMemory", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("dentro del plazo no vuelve a pedir; pasado el plazo, sí", async () => {
    const load = vi.fn(async () => "dato");
    const memory = createMemory<string>(60_000);
    expect(await memory.get("a", load)).toBe("dato");
    expect(await memory.get("a", load)).toBe("dato");
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_001);
    await memory.get("a", load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("no mezcla a una persona con otra", async () => {
    const memory = createMemory<string>(60_000);
    await memory.get("ana", async () => "Ana");
    expect(await memory.get("juan", async () => "Juan")).toBe("Juan");
  });

  it("un error no queda guardado", async () => {
    const memory = createMemory<string>(60_000);
    await expect(memory.get("a", () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await memory.get("a", async () => "ok")).toBe("ok");
  });

  it("guarda solo lo que se le indica (una deuda se vuelve a mirar, para que el aviso se vaya al pagar)", async () => {
    const memory = createMemory<string>(60_000, (v) => v === "al día");
    await memory.get("a", async () => "debe");
    expect(await memory.get("a", async () => "al día")).toBe("al día");
    expect(await memory.get("a", async () => "debe")).toBe("al día");
  });

  it("lo vencido se borra: no crece sin límite", async () => {
    const memory = createMemory<number>(1_000);
    for (let i = 0; i < 50; i++) await memory.get(String(i), async () => i);
    vi.advanceTimersByTime(1_001);
    await memory.get("nuevo", async () => 1);
    expect(memory.size()).toBe(1);
  });
});
