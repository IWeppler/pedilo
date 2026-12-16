import { describe, expect, it } from "vitest";

import { formatPoint, parsePoint, pickPlace } from "./map-point";

describe("parsePoint", () => {
  it("lee las coordenadas como las copia Google Maps", () => {
    expect(parsePoint("-29.230512, -61.769834")).toEqual({ lat: -29.230512, lng: -61.769834 });
    expect(parsePoint(" -29.2 -61.7 ")).toEqual({ lat: -29.2, lng: -61.7 });
  });
  it("vacío es «sin ubicación»; lo que no se entiende, undefined", () => {
    expect(parsePoint("  ")).toBeNull();
    expect(parsePoint("San Martín 123")).toBeUndefined();
    expect(parsePoint("95, -61")).toBeUndefined();
  });
  it("ida y vuelta con formatPoint", () => {
    expect(parsePoint(formatPoint({ lat: -29.2305, lng: -61.7698 }))).toEqual({ lat: -29.2305, lng: -61.7698 });
    expect(formatPoint(null)).toBe("");
  });
});

describe("pickPlace", () => {
  const at = (placeId: string, secondary: string | null) => ({ placeId, main: "San Martín 123", secondary });

  it("prefiere la dirección de la ciudad elegida a la de un pueblo vecino", () => {
    expect(pickPlace([at("a", "Pozo Borrado, Santa Fe"), at("b", "Tostado, Santa Fe")], "tostado")?.placeId).toBe("b");
  });
  it("otra ciudad no sirve: mejor abrir el mapa en el pueblo que en otro lado", () => {
    expect(pickPlace([at("a", "Rosario, Santa Fe")], "Tostado")).toBeNull();
    expect(pickPlace([], "Tostado")).toBeNull();
  });
  it("no distingue tildes", () => {
    expect(pickPlace([at("a", "San Cristobal, Santa Fe")], "San Cristóbal")?.placeId).toBe("a");
  });
});
