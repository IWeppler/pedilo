import { describe, expect, it } from "vitest";

import { billingLateness } from "./billing-lateness";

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
