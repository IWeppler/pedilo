import { describe, expect, it } from "vitest";

import { zonesForDropoff } from "./geo";

// Tostado: la sucursal y dos puntos a ~1,1 km y ~4,4 km hacia el norte.
const branch = { lat: -29.23, lng: -61.77 };
const near = { lat: -29.22, lng: -61.77 };
const far = { lat: -29.19, lng: -61.77 };

const centro = { id: "centro", maxDistanceM: 2_000 };
const afueras = { id: "afueras", maxDistanceM: 5_000 };
const lista = { id: "lista", maxDistanceM: null };

describe("zonesForDropoff", () => {
  it("sin radios, todas las zonas valen y no hace falta ubicación", () => {
    expect(zonesForDropoff([lista], branch, null)).toEqual({ covering: [lista], distanceM: null, needsLocation: false });
  });

  it("con radios, entran las que llegan, de la más chica a la más grande", () => {
    expect(zonesForDropoff([afueras, centro], branch, near).covering).toEqual([centro, afueras]);
    expect(zonesForDropoff([afueras, centro], branch, far).covering).toEqual([afueras]);
  });

  it("fuera de todas las zonas, no hay ninguna", () => {
    const r = zonesForDropoff([centro], branch, far);
    expect(r.covering).toEqual([]);
    expect(r.needsLocation).toBe(false);
    expect(r.distanceM).toBeGreaterThan(4_000);
  });

  it("con radios y sin el punto del cliente, pide ubicación", () => {
    expect(zonesForDropoff([centro], branch, null)).toEqual({ covering: [], distanceM: null, needsLocation: true });
  });

  it("si la sucursal no tiene ubicación, no se puede medir: todas valen", () => {
    expect(zonesForDropoff([centro, afueras], null, near).covering).toEqual([centro, afueras]);
  });

  it("una zona sin radio cubre cualquier punto y va al final", () => {
    expect(zonesForDropoff([lista, centro], branch, far).covering).toEqual([lista]);
    expect(zonesForDropoff([lista, centro], branch, near).covering).toEqual([centro, lista]);
  });
});
