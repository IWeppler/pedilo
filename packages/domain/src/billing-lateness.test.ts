import { describe, expect, it } from "vitest";

import { BILLING_MIN_DEBT_MINOR, billingDebtStart, billingLateness } from "./billing-lateness";

const start = new Date("2027-01-01T03:00:00Z");
const at = (days: number, hours = 0) => new Date(start.getTime() + days * 86_400_000 + hours * 3_600_000);

describe("billingLateness", () => {
  it("sin nada pendiente, o antes de que empiece a contar, está al día", () => {
    expect(billingLateness(null, at(30))).toEqual({ stage: "CURRENT", day: 0, pauseAt: null });
    expect(billingLateness(start, at(0, -1)).stage).toBe("CURRENT");
  });

  it("día 1 aviso, día 5 advertencia y día 10 pausa", () => {
    expect(billingLateness(start, at(0))).toMatchObject({ stage: "NOTICE", day: 1 });
    expect(billingLateness(start, at(3, 23))).toMatchObject({ stage: "NOTICE", day: 4 });
    expect(billingLateness(start, at(4))).toMatchObject({ stage: "WARNING", day: 5 });
    expect(billingLateness(start, at(8, 23))).toMatchObject({ stage: "WARNING", day: 9 });
    expect(billingLateness(start, at(9))).toMatchObject({ stage: "PAUSED", day: 10 });
  });

  it("la pausa es al empezar el día 10", () => {
    expect(billingLateness(start, at(2)).pauseAt).toEqual(at(9));
  });
});

describe("billingDebtStart", () => {
  const debt = (day: number, pesos: number) => ({ startsAt: at(day), outstandingMinor: pesos * 100 });

  it("por debajo de $10.000 no hay mora", () => {
    expect(BILLING_MIN_DEBT_MINOR).toBe(1_000_000);
    expect(billingDebtStart([])).toBeNull();
    expect(billingDebtStart([debt(0, 921), debt(3, 9_000)])).toBeNull();
  });

  it("cuenta desde que lo pendiente llegó a $10.000, no desde lo más viejo", () => {
    // $921 de hace días y después una liquidación que pasa el mínimo: la mora empieza con esa.
    expect(billingDebtStart([debt(0, 921), debt(12, 9_079), debt(15, 500)])).toEqual(at(12));
    expect(billingDebtStart([debt(2, 25_000)])).toEqual(at(2));
  });
});
