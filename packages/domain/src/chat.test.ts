import { describe, expect, it } from "vitest";

import { CHAT_HIDDEN, ContactKind, hideContactData } from "./chat";

describe("chat: datos de contacto ocultos (ADR 0058)", () => {
  it.each([
    "llamame al 3482 15-123456",
    "mi cel +54 9 3482 123456",
    "escribime a juan.perez@gmail.com",
    "pasá por https://wa.me/5493482123456",
    "wa.me/5493482123456",
    "seguinos en @pedilo.ar",
    "www.mitienda.com.ar",
  ])("oculta: %s", (text) => {
    const r = hideContactData(text);
    expect(r.hidden).toBe(true);
    expect(r.text).toContain(CHAT_HIDDEN);
    expect(r.text).not.toMatch(/\d{5,}/);
  });

  it.each(["Belgrano 1234, depto 3", "Son $12.500", "Llego en 5 minutos", "Timbre 2B, piso 4", "¿Cuánto falta?"])("deja: %s", (text) => {
    expect(hideContactData(text)).toEqual({ text, hidden: false, kinds: [] });
  });

  it("dice qué tipo de dato se tapó, sin repetir", () => {
    expect(hideContactData("llamame al 3482 15-123456 o al 3482 15-654321").kinds).toEqual([ContactKind.PHONE]);
    expect(hideContactData("juan@gmail.com, wa.me/5493482123456 o @juan.perez").kinds).toEqual([
      ContactKind.EMAIL,
      ContactKind.LINK,
      ContactKind.HANDLE,
    ]);
  });
});
