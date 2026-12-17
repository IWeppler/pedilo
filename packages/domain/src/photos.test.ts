import { expect, it } from "vitest";

import { thumbnailUrl } from "./photos";

it("la chica solo existe para las fotos que se guardaron en dos tamaños", () => {
  expect(thumbnailUrl("https://x.co/merchants/1/logo-ab.l.webp")).toBe("https://x.co/merchants/1/logo-ab.s.webp");
  expect(thumbnailUrl("/media/merchants/1/logo-ab.webp")).toBe("/media/merchants/1/logo-ab.webp");
  expect(thumbnailUrl(null)).toBeNull();
  expect(thumbnailUrl(undefined)).toBeUndefined();
});
