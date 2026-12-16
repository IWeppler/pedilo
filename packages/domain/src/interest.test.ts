import { describe, expect, it } from "vitest";

import { cityKey, cleanSource, parseContact } from "./interest";

describe("formularios de la web", () => {
  it.each([
    ["3491 555-123", { phone: "+5493491555123", email: null }],
    [" Ana@Example.com ", { phone: null, email: "ana@example.com" }],
    ["ana@", null],
    ["123", null],
    ["", null],
  ])("contacto «%s»", (input, expected) => expect(parseContact(input)).toEqual(expected));

  it("agrupa la misma ciudad escrita distinto", () => {
    expect(cityKey("  San  Cristóbal ")).toBe(cityKey("san cristobal"));
    expect(cityKey("Tostado")).not.toBe(cityKey("Ceres"));
  });

  it("el origen del link queda corto y sin caracteres raros", () => {
    expect(cleanSource("QR Plaza")).toBe("qr-plaza");
    expect(cleanSource("<script>")).toBe("script");
    expect(cleanSource("a".repeat(90))).toHaveLength(40);
    expect(cleanSource("  ")).toBeNull();
    expect(cleanSource(null)).toBeNull();
  });
});
