import { describe, expect, it } from "vitest";

import { cityKey, cleanSource, interestLink, lastWeeks, parseContact, weekStart } from "./interest";

describe("formularios de la web", () => {
  it("la semana empieza el lunes, con la hora de Argentina", () => {
    expect(weekStart(new Date("2026-12-16T15:00:00Z"))).toBe("2026-12-14"); // miércoles
    expect(weekStart(new Date("2026-12-14T02:59:00Z"))).toBe("2026-12-07"); // en Argentina todavía es domingo
    expect(weekStart(new Date("2026-12-14T03:00:00Z"))).toBe("2026-12-14");
  });

  it("las últimas semanas van de la más vieja a la actual, aunque cambie el año", () => {
    expect(lastWeeks(3, new Date("2027-01-06T15:00:00Z"))).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
  });

  it("arma el link de una campaña", () => {
    expect(interestLink("https://voyya.vercel.app/", "ANY", "QR Plaza")).toBe("https://voyya.vercel.app/encuesta?origen=qr-plaza");
    expect(interestLink("https://voyya.vercel.app", "CUSTOMER", "")).toBe("https://voyya.vercel.app/encuesta/clientes");
    expect(interestLink("https://voyya.vercel.app", "MERCHANT", "")).toBe("https://voyya.vercel.app/encuesta/comercios");
    expect(interestLink("https://voyya.vercel.app", "COURIER", "wsp")).toBe("https://voyya.vercel.app/encuesta/repartidores?origen=wsp");
  });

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
    expect(cleanSource("Cámara de Comercio, Año 1")).toBe("camara-de-comercio-ano-1");
    expect(cleanSource("<script>")).toBe("script");
    expect(cleanSource("a".repeat(90))).toHaveLength(40);
    expect(cleanSource("  ")).toBeNull();
    expect(cleanSource(null)).toBeNull();
  });
});
