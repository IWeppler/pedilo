import { describe, expect, it } from "vitest";

import { shareInFlight } from "../src/lib/share-in-flight";

describe("shareInFlight", () => {
  it("comparte el cálculo en curso y vuelve a calcular cuando termina", async () => {
    const share = shareInFlight<object, number>();
    const db = {};
    let runs = 0;
    const run = async () => ++runs;
    expect(await Promise.all([share(db, "a", run), share(db, "a", run)])).toEqual([1, 1]);
    expect(await share(db, "a", run)).toBe(2);
    expect(await Promise.all([share(db, "a", run), share(db, "b", run), share({}, "a", run)])).toEqual([3, 4, 5]);
  });

  it("un error llega a todos los que esperaban y no queda guardado", async () => {
    const share = shareInFlight<object, number>();
    const db = {};
    const fail = async () => Promise.reject(new Error("sin base"));
    const results = await Promise.allSettled([share(db, "a", fail), share(db, "a", fail)]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await share(db, "a", async () => 1)).toBe(1);
  });
});
