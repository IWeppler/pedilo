import { describe, expect, it } from "vitest";

import { estimateArrival, isEtaLate } from "./eta";

const now = new Date("2026-12-04T00:00:00.000Z"); // 21:00 en Argentina
const min = (d: Date) => Math.round((d.getTime() - now.getTime()) / 60_000);

describe("hora estimada de llegada (ADR 0057)", () => {
  it("en cocina: preparación + viaje; sin cargar usa 25 min", () => {
    const w = estimateArrival({ now, stage: "KITCHEN", fulfillment: "DELIVERY", prepMinutes: 20, scheduledFor: null });
    expect([min(w.from), min(w.to)]).toEqual([30, 40]);
    const d = estimateArrival({ now, stage: "KITCHEN", fulfillment: "DELIVERY", prepMinutes: null, scheduledFor: null });
    expect([min(d.from), min(d.to)]).toEqual([35, 45]);
  });

  it("retiro: preparación y una franja de 10 min; listo, ya", () => {
    const w = estimateArrival({ now, stage: "KITCHEN", fulfillment: "PICKUP", prepMinutes: 15, scheduledFor: null });
    expect([min(w.from), min(w.to)]).toEqual([15, 25]);
    const r = estimateArrival({ now, stage: "READY", fulfillment: "PICKUP", prepMinutes: 15, scheduledFor: null });
    expect([min(r.from), min(r.to)]).toEqual([0, 0]);
  });

  it("listo para salir y en camino", () => {
    const r = estimateArrival({ now, stage: "READY", fulfillment: "DELIVERY", prepMinutes: 20, scheduledFor: null });
    expect([min(r.from), min(r.to)]).toEqual([10, 20]);
    const o = estimateArrival({ now, stage: "ON_THE_WAY", fulfillment: "DELIVERY", prepMinutes: 20, scheduledFor: null });
    expect([min(o.from), min(o.to)]).toEqual([5, 15]);
  });

  it("programado: su franja de 30 min hasta que sale", () => {
    const slot = new Date(now.getTime() + 120 * 60_000);
    const w = estimateArrival({ now, stage: "KITCHEN", fulfillment: "DELIVERY", prepMinutes: 20, scheduledFor: slot });
    expect([min(w.from), min(w.to)]).toEqual([120, 150]);
    const o = estimateArrival({ now, stage: "ON_THE_WAY", fulfillment: "DELIVERY", prepMinutes: 20, scheduledFor: slot });
    expect(min(o.to)).toBe(15);
  });

  it("redondea al minuto siguiente", () => {
    const odd = new Date(now.getTime() + 20_000);
    const w = estimateArrival({ now: odd, stage: "ON_THE_WAY", fulfillment: "DELIVERY", prepMinutes: null, scheduledFor: null });
    expect(w.from.getUTCSeconds()).toBe(0);
    expect(min(w.from)).toBe(6);
  });

  it("demora: la franja se corrió más de 5 min o ya pasó", () => {
    const at = (m: number) => new Date(now.getTime() + m * 60_000);
    expect(isEtaLate({ from: at(30), to: at(40) }, at(40), now)).toBe(false);
    expect(isEtaLate({ from: at(30), to: at(44) }, at(40), now)).toBe(false);
    expect(isEtaLate({ from: at(35), to: at(46) }, at(40), now)).toBe(true);
    expect(isEtaLate({ from: at(30), to: at(40) }, at(40), at(46))).toBe(true);
  });
});
