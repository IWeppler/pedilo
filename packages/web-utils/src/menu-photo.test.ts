import { describe, expect, it } from "vitest";

import { catalogPhotos, countEdited, editPhotoRow, photoImportRows, type PhotoRowRead, toPhotoRows, applyCatalogItem } from "./menu-photo";

const read = (over: Partial<PhotoRowRead> = {}): PhotoRowRead => ({
  name: "Muzzarella",
  priceMinor: 950000,
  section: "Pizzas",
  description: null,
  review: null,
  catalog: null,
  ...over,
});
const coca = { barcode: "7790895007217", name: "Gaseosa Coca-Cola 1,75 L", imageUrl: "https://x/coca.jpg" };

describe("filas de la carta en la pantalla de revisión (ADR 0075)", () => {
  it("lo que se leyó bien entra; lo marcado para revisar queda afuera hasta que alguien lo mire", () => {
    const rows = toPhotoRows([read(), read({ name: "Napolitana", review: "Parece tener tamaños" })]);
    expect(rows.map((r) => r.include)).toEqual([true, false]);
    expect(photoImportRows(rows)).toEqual({
      rows: [{ name: "Muzzarella", priceMinor: 950000, section: "Pizzas", description: null, barcode: null }],
      keys: [0],
    });
  });

  it("corregir una fila marcada la incluye y la cuenta como editada", () => {
    const [row] = toPhotoRows([read({ priceMinor: null, review: "No se lee el precio" })]);
    const fixed = editPhotoRow(row!, { price: "9.500" });
    expect(fixed).toMatchObject({ include: true, edited: true });
    expect(photoImportRows([fixed]).rows[0]!.priceMinor).toBe(950000);
    expect(countEdited([fixed, ...toPhotoRows([read()])])).toBe(1);
  });

  it("un precio que no se entiende llega como null, para que la API lo marque con error", () => {
    const row = editPhotoRow(toPhotoRows([read()])[0]!, { price: "consultar" });
    expect(photoImportRows([row]).rows[0]!.priceMinor).toBeNull();
  });

  it("con ficha del catálogo usa su nombre y su código; si se la saca, vuelve lo que decía la carta", () => {
    const [row] = toPhotoRows([read({ name: "Coca 1,75", catalog: coca })]);
    expect(photoImportRows([row!]).rows[0]).toMatchObject({ name: coca.name, barcode: coca.barcode });
    const without = applyCatalogItem(row!, false);
    expect(photoImportRows([without]).rows[0]).toMatchObject({ name: "Coca 1,75", barcode: null });
  });

  it("pide la foto del catálogo solo para los productos nuevos que usan una ficha con foto", () => {
    const rows = toPhotoRows([
      read(),
      read({ name: "Coca", catalog: coca }),
      read({ name: "Fernet", catalog: { ...coca, barcode: "7790957000125", imageUrl: null } }),
      read({ name: "Pepsi", catalog: { ...coca, barcode: "7790001000012" } }),
    ]);
    const { keys } = photoImportRows(rows);
    const results = [
      { index: 0, action: "create", productId: "a" },
      { index: 1, action: "create", productId: "b" },
      { index: 2, action: "create", productId: "c" },
      { index: 3, action: "update", productId: "d" },
    ];
    expect(catalogPhotos(rows, keys, results)).toEqual([{ productId: "b", barcode: coca.barcode }]);
  });
});
