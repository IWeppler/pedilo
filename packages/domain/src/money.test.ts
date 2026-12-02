import { describe, expect, it } from "vitest";

import { divideRoundHalfUp, formatARS, formatARSWhole, pesos } from "./money";

describe("money", () => {
  it("pesos → centavos", () => {
    expect(pesos(30_000)).toBe(3_000_000);
    expect(pesos(0.1)).toBe(10);
  });

  it("redondeo half-up", () => {
    expect(divideRoundHalfUp(BigInt(5), BigInt(10))).toBe(BigInt(1)); // 0,5 → 1
    expect(divideRoundHalfUp(BigInt(4), BigInt(10))).toBe(BigInt(0)); // 0,4 → 0
    expect(divideRoundHalfUp(BigInt(15), BigInt(10))).toBe(BigInt(2)); // 1,5 → 2
    expect(divideRoundHalfUp(BigInt(0), BigInt(10))).toBe(BigInt(0));
  });

  it("formato en pesos argentinos", () => {
    expect(formatARS(348_000)).toBe("$ 3.480");
    expect(formatARS(5)).toBe("$ 0");
    expect(formatARS(123_456_789)).toBe("$ 1.234.568"); // sin centavos: redondea half-up
    expect(formatARS(-150)).toBe("-$ 2");
  });
});

describe("formatARSWhole", () => {
  it("pesos enteros con separador de miles, redondeando half-up", () => {
    expect(formatARSWhole(348_000)).toBe("$ 3.480");
    expect(formatARSWhole(150_049)).toBe("$ 1.500");
    expect(formatARSWhole(150_050)).toBe("$ 1.501");
    expect(formatARSWhole(0)).toBe("$ 0");
    expect(formatARSWhole(123_456_700)).toBe("$ 1.234.567");
    expect(formatARSWhole(-150_000)).toBe("-$ 1.500");
  });
});
