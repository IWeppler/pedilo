import { describe, expect, it } from "vitest";

import { parseExpected, scoreMenu } from "../src/modules/menu-photo/score";

const row = (name: string, pesos: number | null, review: string | null = null) => ({
  name,
  priceMinor: pesos === null ? null : pesos * 100,
  section: null,
  description: null,
  review,
});

describe("medición de la lectura de cartas (ADR 0075)", () => {
  const expected = parseExpected("Nombre;Precio\r\nMuzzarella;9500\r\nJamón y queso;11.000\r\n\r\n");

  it("lee la planilla de lo esperado", () => {
    expect(expected).toEqual([
      { name: "Muzzarella", priceMinor: 950000 },
      { name: "Jamón y queso", priceMinor: 1100000 },
    ]);
  });
  it("avisa en qué línea hay un precio que no se entiende", () => {
    expect(() => parseExpected("Nombre;Precio\nMuzzarella;consultar")).toThrow("línea 2");
  });
  it("cuenta bien la fila con el mismo nombre, sin mirar tildes ni mayúsculas, y el mismo precio", () => {
    expect(scoreMenu(expected, [row("MUZZARELLA", 9500), row("Jamon y queso", 11000)])).toEqual({ correct: 2, total: 2, wrong: [] });
  });
  it("cuentan como mal el precio equivocado, lo que falta, lo que sobra y lo que hay que revisar", () => {
    expect(scoreMenu(expected, [row("Muzzarella", 9000), row("Teléfono", 1234)])).toMatchObject({ correct: 0, total: 3 });
    expect(scoreMenu(expected, [row("Muzzarella", 9500, "No se lee bien"), row("Jamón y queso", 11000)])).toMatchObject({ correct: 1, total: 2 });
  });
});
