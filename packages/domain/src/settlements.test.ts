import { describe, expect, it } from "vitest";

import { lastWeeklyCutoff, settlementStatus } from "./settlements";

const tz = "America/Argentina/Buenos_Aires"; // UTC-3

describe("lastWeeklyCutoff", () => {
  it("devuelve el lunes 08:00 local anterior", () => {
    // Miércoles 2026-11-25 15:42 local (18:42 UTC) → lunes 2026-11-23 08:00 local = 11:00 UTC.
    expect(lastWeeklyCutoff(new Date("2026-11-25T18:42:37Z"), tz).toISOString()).toBe("2026-11-23T11:00:00.000Z");
  });

  it("lunes 07:59 local todavía es la semana anterior; lunes 08:00 es el corte nuevo", () => {
    expect(lastWeeklyCutoff(new Date("2026-11-30T10:59:00Z"), tz).toISOString()).toBe("2026-11-23T11:00:00.000Z");
    expect(lastWeeklyCutoff(new Date("2026-11-30T11:00:00Z"), tz).toISOString()).toBe("2026-11-30T11:00:00.000Z");
  });

  it("domingo a la noche cae en la semana que cortó el lunes anterior", () => {
    expect(lastWeeklyCutoff(new Date("2026-11-30T02:00:00Z"), tz).toISOString()).toBe("2026-11-23T11:00:00.000Z");
  });

  it("usa la hora local, no UTC: lunes 09:00 UTC es 06:00 en Argentina, antes del corte", () => {
    expect(lastWeeklyCutoff(new Date("2026-11-30T09:00:00Z"), tz).toISOString()).toBe("2026-11-23T11:00:00.000Z");
  });

  it("acepta otro minuto de corte", () => {
    expect(lastWeeklyCutoff(new Date("2026-11-30T03:00:00Z"), tz, 0).toISOString()).toBe("2026-11-30T03:00:00.000Z");
  });
});

describe("settlementStatus", () => {
  const dueAt = new Date("2026-12-07T03:00:00Z");
  const before = new Date("2026-12-01T00:00:00Z");
  const after = new Date("2026-12-08T00:00:00Z");

  it("pendiente, parcial, pagada y vencida", () => {
    expect(settlementStatus({ totalMinor: 1000, paidMinor: 0, dueAt }, before)).toBe("PENDING");
    expect(settlementStatus({ totalMinor: 1000, paidMinor: 400, dueAt }, before)).toBe("PARTIALLY_PAID");
    expect(settlementStatus({ totalMinor: 1000, paidMinor: 1000, dueAt }, after)).toBe("PAID");
    expect(settlementStatus({ totalMinor: 1000, paidMinor: 400, dueAt }, after)).toBe("OVERDUE");
    expect(settlementStatus({ totalMinor: 1000, paidMinor: 0, dueAt }, after)).toBe("OVERDUE");
  });
});
