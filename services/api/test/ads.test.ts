import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bearer, createTestContext, type TestContext } from "./helpers";

/** Banners de los comercios con moderación (ADR 0048). */

let ctx: TestContext;
let dir: string;
let admin: string;
let owner: string;
let merchantId: string;
let cityId: string;
let otherCityId: string;

type Body = Record<string, unknown>;
const req = (method: "GET" | "POST" | "PUT", url: string, opts: { token?: string; payload?: Body } = {}) =>
  ctx.app.inject({ method, url, headers: { ...(opts.token && bearer(opts.token)) }, ...(opts.payload !== undefined && { payload: opts.payload }) });

function upload(url: string, bytes: Buffer) {
  const boundary = `----pedilo${Date.now()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="banner.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return ctx.app.inject({ method: "PUT", url, headers: { ...bearer(owner), "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
}
const image = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 60, b: 40 } } })
    .jpeg()
    .toBuffer();

const DAY = 24 * 60 * 60 * 1000;
const base = () => `/v1/merchants/${merchantId}/banners`;
const draft = (over: Body = {}, start = Date.now() - 60_000) =>
  req("POST", base(), {
    token: owner,
    payload: {
      cityId,
      title: "20% en pizzas todo diciembre",
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 7 * DAY).toISOString(),
      ...over,
    },
  });
const balance = async () => (await req("GET", `/v1/merchants/${merchantId}/billing`, { token: owner })).json().balanceMinor as number;
const publicBanners = async () => (await req("GET", "/v1/public/cities/tostado/banners")).json() as Array<{ id: string }>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pedilo-ads-"));
  ctx = await createTestContext({ media: { driver: "local", dir } });
  admin = await ctx.adminToken();
  owner = (await ctx.tokenFor()).token;
  // Tarifa y cupo desde el panel del admin: uno a la vez por ciudad para probar el cupo.
  expect((await req("PUT", "/v1/admin/ads/settings", { token: owner, payload: { bannerDailyMinor: 1, maxBannersPerCity: 1 } })).statusCode).toBe(403);
  const settings = await req("PUT", "/v1/admin/ads/settings", { token: admin, payload: { bannerDailyMinor: 200_000, maxBannersPerCity: 1 } });
  expect(settings.json()).toMatchObject({ bannerDailyMinor: 200_000, maxBannersPerCity: 1 });
  cityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Tostado", province: "Santa Fe" } })).json().id;
  otherCityId = (await req("POST", "/v1/admin/cities", { token: admin, payload: { name: "Ceres", province: "Santa Fe" } })).json().id;
  const rubro = (await req("POST", "/v1/admin/categories", { token: admin, payload: { kind: "MERCHANT", name: "Gastronomía" } })).json().id;
  merchantId = (
    await req("POST", "/v1/merchants", {
      token: owner,
      payload: { displayName: "Pizzería Banner", legalName: "Ana Gómez", taxId: "20-12345678-6", categoryId: rubro, contactPhone: "3491 123456" },
    })
  ).json().id;
  const branchId = (
    await req("POST", `/v1/merchants/${merchantId}/branches`, {
      token: owner,
      payload: { name: "Centro", cityId, addressLine: "San Martín 123", phone: "3491 111222", acceptsPickup: true, acceptsDelivery: false },
    })
  ).json().id;
  const allDay = Array.from({ length: 7 }, (_, weekday) => ({ weekday, opensAt: "00:00", closesAt: "24:00" }));
  await req("PUT", `/v1/merchants/${merchantId}/branches/${branchId}/hours`, { token: owner, payload: { ranges: allDay } });
  await req("POST", `/v1/merchants/${merchantId}/submit`, { token: owner });
  await req("POST", `/v1/admin/merchants/${merchantId}/approve`, { token: admin });
});
afterAll(async () => {
  await ctx.close();
  await rm(dir, { recursive: true, force: true });
});

describe("banners (ADR 0048)", () => {
  let bannerId: string;

  it("borrador: ciudad propia, imagen 2:1 con resolución mínima", async () => {
    expect((await req("GET", `${base()}/specs`, { token: owner })).json()).toMatchObject({ minWidth: 720, minHeight: 360, dailyPriceMinor: 200_000 });
    expect((await draft({ cityId: otherCityId })).statusCode).toBe(400);
    const created = await draft();
    expect(created.statusCode).toBe(201);
    bannerId = created.json().id;
    expect(created.json()).toMatchObject({ status: "DRAFT", phase: "DRAFT", days: 7, priceMinor: 1_400_000 });

    // Sin imagen no se envía.
    expect((await req("POST", `${base()}/${bannerId}/submit`, { token: owner })).statusCode).toBe(400);
    const low = await upload(`${base()}/${bannerId}/image`, await image(1000, 300));
    expect(low.json().error.details.reason).toBe("LOW_RESOLUTION");
    const ok = await upload(`${base()}/${bannerId}/image?focusY=0`, await image(1600, 1200));
    expect(ok.statusCode, ok.body).toBe(200);
    const stored = await ctx.app.inject({ method: "GET", url: ok.json().imageUrl });
    expect(await sharp(stored.rawPayload).metadata()).toMatchObject({ width: 1080, height: 540, format: "webp" });
  });

  it("revisión: rechazo con motivo, se corrige y se reenvía; aprobado se cobra y se ve", async () => {
    expect((await req("POST", `${base()}/${bannerId}/submit`, { token: owner })).json()).toMatchObject({ status: "IN_REVIEW" });
    expect((await upload(`${base()}/${bannerId}/image`, await image(1600, 800))).json().error.details.reason).toBe("BANNER_IN_REVIEW");
    expect((await req("GET", "/v1/admin/banners?status=IN_REVIEW", { token: admin })).json().map((b: { id: string }) => b.id)).toEqual([bannerId]);

    const reason = "Tiene un número de WhatsApp: sacalo, los pedidos van por Pedilo.";
    expect((await req("POST", `/v1/admin/banners/${bannerId}/reject`, { token: admin, payload: { reason: "mal" } })).statusCode).toBe(400);
    const rejected = await req("POST", `/v1/admin/banners/${bannerId}/reject`, { token: admin, payload: { reason } });
    expect(rejected.json()).toMatchObject({ status: "REJECTED", rejectionReason: reason });
    expect(await publicBanners()).toEqual([]);

    expect((await upload(`${base()}/${bannerId}/image`, await image(1600, 800))).statusCode).toBe(200);
    await req("POST", `${base()}/${bannerId}/submit`, { token: owner });
    const before = await balance();
    const approved = await req("POST", `/v1/admin/banners/${bannerId}/approve`, { token: admin });
    expect(approved.json()).toMatchObject({ status: "APPROVED", phase: "LIVE", rejectionReason: null });
    expect(approved.json().events.map((e: { action: string }) => e.action)).toEqual([
      "CREATED",
      "EDITED",
      "SUBMITTED",
      "REJECTED",
      "EDITED",
      "SUBMITTED",
      "APPROVED",
    ]);
    expect((await balance()) - before).toBe(1_400_000);
    expect(await publicBanners()).toMatchObject([{ id: bannerId, merchant: { name: "Pizzería Banner" } }]);
  });

  it("métricas, pausa y contenido bloqueado; cupo por ciudad", async () => {
    await req("POST", `/v1/public/banners/${bannerId}/events`, { payload: { kind: "impression" } });
    await req("POST", `/v1/public/banners/${bannerId}/events`, { payload: { kind: "impression" } });
    await req("POST", `/v1/public/banners/${bannerId}/events`, { payload: { kind: "click" } });
    const [mine] = (await req("GET", base(), { token: owner })).json();
    expect(mine).toMatchObject({ impressions: 2, clicks: 1 });

    const edit = await req("PUT", `${base()}/${bannerId}`, {
      token: owner,
      payload: { cityId, title: "Otro texto", startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + DAY).toISOString() },
    });
    expect(edit.json().error.details.reason).toBe("BANNER_LOCKED");
    expect((await req("POST", `${base()}/${bannerId}/pause`, { token: owner, payload: { paused: true } })).json()).toMatchObject({ phase: "PAUSED" });
    expect(await publicBanners()).toEqual([]);

    // La ciudad admite uno a la vez (lo fijó el admin arriba): otro en las mismas fechas no entra.
    const second = (await draft({ title: "Envío gratis el finde" })).json().id;
    await upload(`${base()}/${second}/image`, await image(1600, 800));
    await req("POST", `${base()}/${second}/submit`, { token: owner });
    expect((await req("POST", `/v1/admin/banners/${second}/approve`, { token: admin })).json().error.details.reason).toBe("NO_SLOTS");
  });
});
