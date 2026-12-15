import { describe, expect, it } from "vitest";

import { localArgentinePhone, toArgentineMobile } from "./phone";

describe("teléfono argentino para el código (ADR 0077)", () => {
  it.each(["3491 555123", "03491 555123", "+54 9 3491 555123", "549 3491 555-123", "54 3491 555123", "(3491) 55-5123"])("%s", (input) => {
    expect(toArgentineMobile(input)).toBe("+5493491555123");
  });

  it.each(["", "555123", "3491 15 555123", "0 3491 15 555123", "1234567890123"])("no sirve: %s", (input) => {
    expect(toArgentineMobile(input)).toBeNull();
  });

  it("muestra los 10 dígitos", () => {
    expect(localArgentinePhone("+5493491555123")).toBe("3491 555123");
    expect(localArgentinePhone("5493491555123")).toBe("3491 555123");
    expect(localArgentinePhone(null)).toBe("");
  });
});
