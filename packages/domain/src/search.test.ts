import { describe, expect, it } from "vitest";
import { createSearchScorer, normalizeSearch, rankSearchResults } from "./search";

describe("customer search", () => {
  it("normalizes accents, case, punctuation and whitespace", () => {
    expect(normalizeSearch("  PIZZERÍA—Don   José! ")).toBe("pizzeria don jose");
    expect(createSearchScorer("pizzeria jose")("Pizzería Don José")).not.toBeNull();
  });
  it.each([
    ["hamburgesa", "Hamburguesa completa"],
    ["hamburgesaa", "Hamburguesa completa"],
    ["hambruguesa", "Hamburguesa completa"],
    ["pizaz", "Pizza de muzzarella"],
    ["pizeria", "Pizzería Don Pepe"],
    ["don peep", "Pizzería Don Pepe"],
    ["pizza muzzarela", "Pizza de muzzarella"],
    ["muzzarela pizza", "Pizza de muzzarella"],
    ["hambur", "Hamburguesa completa"],
  ])("finds %s in %s", (query, text) => {
    expect(createSearchScorer(query)(text)).not.toBeNull();
  });
  it("does not turn short words, numbers or unrelated queries into matches", () => {
    for (const [query, text] of [["sol", "Sal"], ["25", "35"], ["coca3l", "Coca2l"], ["don sol", "Don Pepe"], ["hamburguesa", "Heladería"], ["pizza vegana", "Pizza de carne"]]) {
      expect(createSearchScorer(query!)(text!)).toBeNull();
    }
  });
  it("ranks literal matches ahead of typo matches and keeps ties stable", () => {
    expect(rankSearchResults(["Pizzería Zeta", "Pizza Norte", "Pizza Sur", "Heladería"], "pizza", (name) => name)).toEqual(["Pizza Norte", "Pizza Sur", "Pizzería Zeta"]);
    expect(rankSearchResults(["Hamburguesa", "Hamburgesa"], "hamburgesa", (name) => name)).toEqual(["Hamburgesa", "Hamburguesa"]);
  });
  it("an empty or punctuation-only query keeps the full original list", () => {
    expect(rankSearchResults(["Sol", "Pepe"], " ! ", (name) => name)).toEqual(["Sol", "Pepe"]);
  });
  it("handles long input without unbounded fuzzy matching", () => {
    expect(createSearchScorer("x".repeat(1000))("Hamburguesa")).toBeNull();
    expect(createSearchScorer("pizza")("x".repeat(1000))).toBeNull();
  });
});
