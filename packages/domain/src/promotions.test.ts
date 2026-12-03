import { describe, expect, it } from "vitest";

import {
  bestPromotion,
  discountLabel,
  evaluatePlatformPromotion,
  evaluatePromotion,
  normalizeCouponCode,
  offerUnitPrice,
  platformDiscountLabel,
  type PromotionRule,
  splitMerchantDiscount,
} from "./promotions";

const lines = [
  { productId: "pizza", totalMinor: 1_800_000 }, // 2 pizzas de $9.000
  { productId: "coca", totalMinor: 300_000 },
];
const rule = (r: Partial<PromotionRule>): PromotionRule => ({
  discountType: "PERCENT",
  value: 10,
  productIds: null,
  minSubtotalMinor: 0,
  maxDiscountMinor: null,
  ...r,
});

describe("promociones (ADR 0030)", () => {
  it("porcentaje sobre todo el pedido, con redondeo half-up", () => {
    expect(evaluatePromotion(rule({ value: 10 }), lines)).toEqual({ ok: true, discountMinor: 210_000 });
    // 33% de $21.000 = $6.930
    expect(evaluatePromotion(rule({ value: 33 }), lines)).toEqual({ ok: true, discountMinor: 693_000 });
    expect(evaluatePromotion(rule({ value: 15 }), [{ productId: "x", totalMinor: 333 }])).toEqual({ ok: true, discountMinor: 50 });
  });

  it("solo los productos alcanzados; con tope", () => {
    expect(evaluatePromotion(rule({ value: 20, productIds: ["pizza"] }), lines)).toEqual({ ok: true, discountMinor: 360_000 });
    expect(evaluatePromotion(rule({ value: 20, productIds: ["pizza"], maxDiscountMinor: 200_000 }), lines)).toEqual({ ok: true, discountMinor: 200_000 });
    expect(evaluatePromotion(rule({ productIds: ["empanada"] }), lines)).toEqual({ ok: false, reason: "NO_ELIGIBLE_ITEMS" });
  });

  it("monto fijo, nunca más que lo alcanzado; mínimo sobre el subtotal", () => {
    expect(evaluatePromotion(rule({ discountType: "FIXED", value: 200_000 }), lines)).toEqual({ ok: true, discountMinor: 200_000 });
    expect(evaluatePromotion(rule({ discountType: "FIXED", value: 500_000, productIds: ["coca"] }), lines)).toEqual({ ok: true, discountMinor: 300_000 });
    expect(evaluatePromotion(rule({ minSubtotalMinor: 2_100_000 }), lines).ok).toBe(true);
    expect(evaluatePromotion(rule({ minSubtotalMinor: 2_100_001 }), lines)).toEqual({ ok: false, reason: "MIN_NOT_MET" });
  });

  it("la mejor de varias", () => {
    const a = rule({ value: 10 });
    const b = rule({ discountType: "FIXED", value: 300_000 });
    const c = rule({ value: 50, minSubtotalMinor: 5_000_000 });
    expect(bestPromotion([a, b, c], lines)).toEqual({ rule: b, discountMinor: 300_000 });
    expect(bestPromotion([c], lines)).toBeNull();
  });

  it("etiqueta, precio tachado y código", () => {
    expect(discountLabel(rule({ value: 20 }))).toBe("20% off");
    expect(discountLabel(rule({ discountType: "FIXED", value: 200_000 }))).toBe("$ 2.000 off");
    expect(offerUnitPrice(rule({ value: 20 }), "pizza", 900_000)).toBe(720_000);
    expect(offerUnitPrice(rule({ value: 20, productIds: ["coca"] }), "pizza", 900_000)).toBeNull();
    expect(offerUnitPrice(rule({ value: 20, minSubtotalMinor: 1 }), "pizza", 900_000)).toBeNull();
    expect(offerUnitPrice(rule({ discountType: "FIXED", value: 100 }), "pizza", 900_000)).toBeNull();
    expect(normalizeCouponCode(" pizza 10 ")).toBe("PIZZA10");
  });

  it("N×M (2x1, 3x2): junta gustos, gratis las más baratas de cada grupo", () => {
    const nxm = (buy: number, pay: number, productIds: string[] | null = ["emp-carne", "emp-jyq"]) =>
      rule({ discountType: "NXM", value: buy, payQuantity: pay, productIds });
    const empanadas = [
      { productId: "emp-carne", totalMinor: 300_000, quantity: 3 }, // 3 × $1.000
      { productId: "emp-jyq", totalMinor: 160_000, quantity: 2 }, // 2 × $800
      { productId: "coca", totalMinor: 300_000, quantity: 1 },
    ];
    // Unidades ordenadas: 1000, 1000, 1000, 800, 800 → grupos [1000,1000] [1000,800]; la 5ª sobra.
    expect(evaluatePromotion(nxm(2, 1), empanadas)).toEqual({ ok: true, discountMinor: 100_000 + 80_000 });
    // 3x2: un grupo [1000,1000,1000] → gratis una de 1000.
    expect(evaluatePromotion(nxm(3, 2), empanadas)).toEqual({ ok: true, discountMinor: 100_000 });
    // Una sola unidad alcanzada: no aplica.
    expect(evaluatePromotion(nxm(2, 1, ["coca"]), empanadas)).toEqual({ ok: false, reason: "NO_ELIGIBLE_ITEMS" });
    expect(discountLabel(nxm(2, 1))).toBe("2x1");
    expect(offerUnitPrice(nxm(2, 1), "emp-carne", 100_000)).toBeNull();
  });
});

describe("envío gratis del comercio", () => {
  const free = rule({ discountType: "FREE_DELIVERY", value: 0, minSubtotalMinor: 1_000_000 });

  it("descuenta el envío si hay envío y llega al mínimo", () => {
    expect(evaluatePromotion(free, lines, { deliveryFeeMinor: 120_000 })).toEqual({ ok: true, discountMinor: 120_000 });
    expect(evaluatePromotion(free, lines)).toEqual({ ok: false, reason: "NO_DELIVERY_FEE" });
    expect(evaluatePromotion(free, [{ productId: "coca", totalMinor: 300_000 }], { deliveryFeeMinor: 120_000 })).toEqual({ ok: false, reason: "MIN_NOT_MET" });
    expect(discountLabel(free)).toBe("Envío gratis");
  });

  it("compite con las otras ofertas: gana la que más ahorra", () => {
    const tenPercent = rule({ value: 10 }); // $2.100 sobre $21.000
    expect(bestPromotion([free, tenPercent], lines, { deliveryFeeMinor: 120_000 })!.rule).toBe(tenPercent);
    expect(bestPromotion([free, tenPercent], lines, { deliveryFeeMinor: 300_000 })!.rule).toBe(free);
  });

  it("el descuento del envío no baja la base de productos", () => {
    expect(splitMerchantDiscount("FREE_DELIVERY", 120_000)).toEqual({ productsMinor: 0, deliveryMinor: 120_000 });
    expect(splitMerchantDiscount("PERCENT", 210_000)).toEqual({ productsMinor: 210_000, deliveryMinor: 0 });
    expect(splitMerchantDiscount(null, 0)).toEqual({ productsMinor: 0, deliveryMinor: 0 });
  });
});

describe("promos de Pedilo", () => {
  const order = { subtotalMinor: 1_000_000, merchantDiscountMinor: 200_000, deliveryFeeMinor: 150_000 };
  it("el porcentaje va sobre lo que quedó después de la promo del comercio", () => {
    expect(evaluatePlatformPromotion({ benefit: "PERCENT", value: 10, minSubtotalMinor: 0, maxDiscountMinor: null }, order)).toEqual({ ok: true, discountMinor: 80_000 });
    expect(evaluatePlatformPromotion({ benefit: "PERCENT", value: 50, minSubtotalMinor: 0, maxDiscountMinor: 100_000 }, order)).toEqual({ ok: true, discountMinor: 100_000 });
  });
  it("el monto fijo nunca deja el total negativo", () => {
    expect(evaluatePlatformPromotion({ benefit: "FIXED", value: 5_000_000, minSubtotalMinor: 0, maxDiscountMinor: null }, order)).toEqual({ ok: true, discountMinor: 800_000 });
  });
  it("envío gratis descuenta el envío; sin envío no aplica", () => {
    const rule = { benefit: "FREE_DELIVERY", value: 0, minSubtotalMinor: 500_000, maxDiscountMinor: null } as const;
    expect(evaluatePlatformPromotion(rule, order)).toEqual({ ok: true, discountMinor: 150_000 });
    expect(evaluatePlatformPromotion(rule, { ...order, deliveryFeeMinor: 0 })).toEqual({ ok: false, reason: "NO_DELIVERY_FEE" });
    expect(evaluatePlatformPromotion(rule, { ...order, subtotalMinor: 400_000 })).toEqual({ ok: false, reason: "MIN_NOT_MET" });
    expect(platformDiscountLabel(rule)).toBe("Envío gratis");
  });
});
