import { describe, expect, it } from "vitest";

import { cellPriceMinor, cellText, guessMapping, looksLikeHeader, parseCsv, toImportRows } from "./spreadsheet";

describe("parseCsv", () => {
  it("detecta punto y coma y respeta comillas", () => {
    expect(parseCsv('﻿Nombre;Precio\r\n"Coca; 1,5 L";"3.500,50"\r\nAgua;"Dijo ""hola"""\n')).toEqual([
      ["Nombre", "Precio"],
      ["Coca; 1,5 L", "3.500,50"],
      ["Agua", 'Dijo "hola"'],
    ]);
  });

  it("detecta coma y tabulación", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("guessMapping", () => {
  it("reconoce encabezados comunes sin tildes ni mayúsculas", () => {
    expect(guessMapping(["Código", "PRODUCTO", "Precio de costo", "Precio Venta", "Stock", "Rubro"])).toEqual({
      barcode: 0,
      name: 1,
      price: 3,
      section: 5,
      description: null,
    });
  });

  it("con «Artículo», «Descripción» queda como descripción", () => {
    expect(guessMapping(["Artículo", "Descripción", "Precio"])).toMatchObject({ name: 0, description: 1, price: 2 });
  });

  it("sin columna de nombre, «Descripción» es el nombre (sistemas de caja)", () => {
    expect(guessMapping(["Código", "Descripción", "Precio"])).toMatchObject({ barcode: 0, name: 1, description: null, price: 2 });
  });

  it("encabezado o datos", () => {
    expect(looksLikeHeader(["Nombre", "Precio"])).toBe(true);
    expect(looksLikeHeader(["Coca-Cola", 3500])).toBe(false);
  });
});

describe("celdas", () => {
  it("códigos de barras numéricos sin notación científica", () => {
    expect(cellText(7790895000997)).toBe("7790895000997");
    expect(cellText("  Coca   Cola ")).toBe("Coca Cola");
  });

  it("precios de Excel y escritos a mano", () => {
    expect(cellPriceMinor(3500)).toBe(350000);
    expect(cellPriceMinor(3500.5)).toBe(350050);
    expect(cellPriceMinor("$ 3.500,50")).toBe(350050);
    expect(cellPriceMinor("3500")).toBe(350000);
    expect(cellPriceMinor("consultar")).toBeNull();
    expect(cellPriceMinor(null)).toBeNull();
  });

  it("arma las filas y saltea las vacías", () => {
    const table = [
      ["Nombre", "Precio", "EAN"],
      ["Coca", 3500, 7790895000997],
      ["", "", ""],
      ["Agua", "1.800", null],
    ];
    expect(toImportRows(table, guessMapping(table[0]!), true)).toEqual([
      { name: "Coca", priceMinor: 350000, barcode: "7790895000997", section: null, description: null },
      { name: "Agua", priceMinor: 180000, barcode: null, section: null, description: null },
    ]);
  });
});
