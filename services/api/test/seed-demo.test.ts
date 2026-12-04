import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { and, count, eq, isNull } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEMO_COURIERS, DEMO_CUSTOMERS, DEMO_HISTORY, DEMO_MERCHANTS, DEMO_ORDERS, DEMO_PROMOTIONS } from "../src/db/demo-data";
import { type DemoImageSource, seedDemoImages } from "../src/db/demo-images";
import { seedDemo } from "../src/db/demo-seed";
import { deliveries, merchantRatings, merchants, orders, products } from "../src/db/schema";
import { configureMedia, createLocalStorage } from "../src/lib/media";
import { createTestContext, type TestContext } from "./helpers";

/** El seed demo usa los servicios reales: si una regla nueva lo rompe, este test avisa. */
describe("seed demo", () => {
  let ctx: TestContext;
  let mediaDir: string;
  beforeAll(async () => {
    ctx = await createTestContext();
    mediaDir = await mkdtemp(join(tmpdir(), "pedilo-seed-media-"));
    configureMedia(createLocalStorage(mediaDir));
  });
  afterAll(async () => {
    await ctx.close();
    await rm(mediaDir, { recursive: true, force: true });
  });

  // Carga toda la demo dos veces: con la suite entera en paralelo pasa de los 20 s por defecto.
  it("carga todo y es idempotente", { timeout: 60_000 }, async () => {
    const first = await seedDemo(ctx.db, { orderTokenSecret: "test-order-token-secret" });
    expect(first).toMatchObject({
      customers: DEMO_CUSTOMERS.length,
      couriers: DEMO_COURIERS.length,
      promotions: DEMO_PROMOTIONS.length,
      liveOrders: DEMO_ORDERS.length,
      historyOrders: DEMO_HISTORY.length,
    });

    const [{ n: delivered } = { n: 0 }] = await ctx.db.select({ n: count() }).from(deliveries).where(eq(deliveries.status, "DELIVERED"));
    expect(delivered).toBe(DEMO_HISTORY.filter((h) => h.delivery && h.end === "COMPLETED").length);
    const [{ n: ratings } = { n: 0 }] = await ctx.db.select({ n: count() }).from(merchantRatings);
    expect(ratings).toBe(DEMO_HISTORY.filter((h) => h.rating).length);
    const [{ n: total } = { n: 0 }] = await ctx.db.select({ n: count() }).from(orders);

    const second = await seedDemo(ctx.db, { orderTokenSecret: "test-order-token-secret" });
    expect(second).toMatchObject({ customers: 0, couriers: 0, promotions: 0, liveOrders: 0, historyOrders: 0 });
    const [{ n: totalAfter } = { n: 0 }] = await ctx.db.select({ n: count() }).from(orders);
    expect(totalAfter).toBe(total);
  });

  it("completa logos, portadas y fotos de productos (menos los comercios en revisión)", async () => {
    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#e85d2a" } }).png().toBuffer();
    const queries: string[] = [];
    const source: DemoImageSource = {
      async photo(query) {
        queries.push(query);
        return png;
      },
      // Catálogo maestro con una foto inválida: tiene que caer a la otra fuente.
      packaged: async () => Buffer.from("no es una imagen"),
    };

    const first = await seedDemoImages(ctx.db, source);
    expect(first.failed).toEqual([]);
    const editable = DEMO_MERCHANTS.filter((m) => m.status !== "PENDING_REVIEW");
    expect(first.merchantImages).toBe(editable.length * 2);
    const [{ n: withoutImage } = { n: 0 }] = await ctx.db
      .select({ n: count() })
      .from(products)
      .innerJoin(merchants, eq(merchants.id, products.merchantId))
      .where(and(eq(merchants.status, "APPROVED"), isNull(products.imagePath)));
    expect(withoutImage).toBe(0);
    expect(queries).toContain("cheese pizza");

    const second = await seedDemoImages(ctx.db, source);
    expect(second).toEqual({ merchantImages: 0, productImages: 0, failed: [] });
  });
});
