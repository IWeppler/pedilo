import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../src/config";
import { aiUsage, merchants } from "../src/db/schema";
import type { MasterCatalog, MasterItem } from "../src/modules/master-catalog/client";
import { clearMatch } from "../src/modules/menu-photo/catalog-match";
import { createOpenAiMenuReader } from "../src/modules/menu-photo/openai-reader";
import { type MenuItemRead, type MenuReader, MenuReaderError, toMenuRows } from "../src/modules/menu-photo/reader";
import { auditRowsFor, bearer, createTestContext, type TestContext } from "./helpers";

const item = (over: Partial<MenuItemRead> = {}): MenuItemRead => ({
  section: "Pizzas",
  name: "Muzzarella",
  description: null,
  price: 9500,
  review: null,
  reviewDetail: null,
  ...over,
});

describe("filas leídas de la carta", () => {
  it("pasa los pesos a centavos y no marca lo que se leyó bien", () => {
    expect(toMenuRows([item({ description: "Con aceitunas" })])).toEqual([
      { name: "Muzzarella", priceMinor: 950000, section: "Pizzas", description: "Con aceitunas", review: null },
    ]);
  });

  it("sin precio, la fila queda sin precio y marcada para revisar", () => {
    const [row] = toMenuRows([item({ price: null })]);
    expect(row).toMatchObject({ priceMinor: null, review: "No se lee el precio" });
  });

  it("un precio en cero o negativo cuenta como no leído", () => {
    expect(toMenuRows([item({ price: 0 }), item({ name: "Otra", price: -5 })]).map((r) => r.priceMinor)).toEqual([null, null]);
  });

  it("un precio de dos cifras se marca: muchas cartas escriben los miles abreviados", () => {
    expect(toMenuRows([item({ price: 12 })])[0]).toMatchObject({ priceMinor: 1200, review: "Precio muy bajo: ¿faltan los miles?" });
  });

  it("los tamaños se marcan con su detalle", () => {
    expect(toMenuRows([item({ review: "SIZES", reviewDetail: "chica / grande" })])[0]!.review).toBe("Parece tener tamaños o gustos: chica / grande");
  });

  it("el mismo plato en dos fotos que se pisan aparece una sola vez", () => {
    expect(toMenuRows([item(), item({ name: "MUZZARELLA " }), item({ price: 9900 })])).toHaveLength(2);
  });

  it("descarta filas sin nombre y recorta los textos largos", () => {
    const rows = toMenuRows([item({ name: "  " }), item({ description: "a".repeat(700) })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.description).toHaveLength(500);
  });
});

const ficha = (over: Partial<MasterItem>): MasterItem => ({
  gtin14: "07790895007217",
  barcode: "7790895007217",
  name: "Gaseosa Coca-Cola Sabor Original 1,75 Lt",
  brand: "Coca Cola",
  presentation: "1,75 L",
  category: null,
  imageUrl: "https://cadena.example/coca.jpg",
  ...over,
});

describe("ficha clara del catálogo maestro", () => {
  const chica = ficha({ barcode: "7790895000997", name: "Gaseosa Coca-Cola Sabor Original 500 Ml", presentation: "500 ml" });

  it("elige la única que tiene todas las palabras y el mismo tamaño", () => {
    expect(clearMatch("Coca Cola 1.75 litros", [ficha({}), chica])?.barcode).toBe("7790895007217");
    expect(clearMatch("Coca-Cola 1750 ml", [ficha({}), chica])?.barcode).toBe("7790895007217");
  });
  it("si hay más de una posible, no propone ninguna", () => {
    expect(clearMatch("Coca Cola", [ficha({}), chica])).toBeNull();
  });
  it("si el tamaño no coincide, no propone nada", () => {
    expect(clearMatch("Coca Cola 2,25 L", [ficha({})])).toBeNull();
  });
  it("una sola palabra es muy poco para estar seguros", () => {
    expect(clearMatch("Gaseosa", [ficha({})])).toBeNull();
  });
});

describe("lector con OpenAI", () => {
  const usage = {
    input_tokens: 14_000,
    input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 4000 },
    output_tokens: 8000,
    output_tokens_details: { reasoning_tokens: 300 },
    total_tokens: 22_000,
  };
  const message = (content: unknown) => ({
    id: "resp_1",
    object: "response",
    status: "completed",
    output: [{ id: "msg_1", type: "message", role: "assistant", status: "completed", content: [content] }],
    usage,
  });
  const reader = (reply: unknown, status = 200) => {
    const sent: Array<Record<string, any>> = [];
    const menuReader = createOpenAiMenuReader({
      apiKey: "sk-test",
      maxRetries: 0,
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } });
      },
    });
    return { menuReader, sent };
  };
  const text = (value: unknown) => message({ type: "output_text", text: JSON.stringify(value), annotations: [] });

  it("manda cada foto con el detalle original, sin guardar el pedido, y calcula el costo", async () => {
    const { menuReader, sent } = reader(text({ items: [item()] }));
    const res = await menuReader.read([Buffer.from("a"), Buffer.from("b")], false);
    expect(res.items).toEqual([item()]);
    // 8000 × 0,10 + 2000 × 0,01 + 4000 × 0,125 + 8000 × 0,50 = 5320 micro-dólares.
    expect(res.usage).toEqual({ model: "gpt-6-luna", inputTokens: 14_000, outputTokens: 8000, costMicros: 5320 });
    expect(sent[0]).toMatchObject({ model: "gpt-6-luna", store: false, reasoning: { effort: "low" } });
    expect(sent[0]!.text.format).toMatchObject({ type: "json_schema", strict: true });
    const images = sent[0]!.input[0].content.filter((c: { type: string }) => c.type === "input_image");
    expect(images).toEqual([
      { type: "input_image", detail: "original", image_url: "data:image/jpeg;base64,YQ==" },
      { type: "input_image", detail: "original", image_url: "data:image/jpeg;base64,Yg==" },
    ]);
  });

  it("con más detalle usa el modelo de nivel medio", async () => {
    const { menuReader, sent } = reader(text({ items: [] }));
    const res = await menuReader.read([Buffer.from("a")], true);
    expect(sent[0]!.model).toBe("gpt-6-sol");
    expect(res.usage.model).toBe("gpt-6-sol");
  });

  it("si se niega, avisa y conserva el consumo", async () => {
    const { menuReader } = reader(message({ type: "refusal", refusal: "No puedo" }));
    const err = await menuReader.read([Buffer.from("a")], false).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MenuReaderError);
    expect(err).toMatchObject({ reason: "REFUSED", usage: { costMicros: 5320 } });
  });

  it("si la respuesta quedó cortada, no devuelve una carta a medias", async () => {
    const { menuReader } = reader({ ...text({ items: [item()] }), status: "incomplete", incomplete_details: { reason: "max_output_tokens" } });
    await expect(menuReader.read([Buffer.from("a")], false)).rejects.toMatchObject({ reason: "INCOMPLETE" });
  });

  it("si OpenAI falla, es un error del servicio sin consumo", async () => {
    const { menuReader } = reader({ error: { message: "caído" } }, 500);
    await expect(menuReader.read([Buffer.from("a")], false)).rejects.toMatchObject({ reason: "UPSTREAM", usage: null });
  });
});

describe("configuración", () => {
  const base = { NODE_ENV: "test", DATABASE_URL: "postgres://x" };
  it("sin OPENAI_API_KEY, o vacía, la lectura queda apagada", () => {
    expect(loadConfig(base).openai).toBeNull();
    expect(loadConfig({ ...base, OPENAI_API_KEY: "" }).openai).toBeNull();
  });
  it("con la clave, se prende", () => {
    expect(loadConfig({ ...base, OPENAI_API_KEY: "sk-0123456789" }).openai).toEqual({ apiKey: "sk-0123456789" });
  });
});

describe("carga del menú desde la carta (ADR 0075)", () => {
  let ctx: TestContext;
  let admin: string;
  let owner: string;
  let stranger: string;
  let merchantId: string;
  let kioscoId: string;
  let photo: Buffer;
  let reads: Array<{ images: Buffer[]; detail: boolean }> = [];
  let answer: () => MenuItemRead[] = () => [item()];

  const usage = { model: "gpt-6-luna", inputTokens: 14_000, outputTokens: 8000, costMicros: 5400 };
  const fakeReader: MenuReader = {
    async read(images, detail) {
      reads.push({ images, detail });
      return { items: answer(), usage };
    },
  };
  const searches: string[] = [];
  const catalog: MasterCatalog = {
    async search(q) {
      searches.push(q);
      return [ficha({})];
    },
    byCode: async () => null,
    fetchImage: async () => Buffer.alloc(0),
  };

  const req = (method: "GET" | "POST" | "PUT", url: string, token: string, payload?: Record<string, unknown>) =>
    ctx.app.inject({ method, url, headers: bearer(token), ...(payload && { payload }) });
  const photoUrl = (id = merchantId) => `/v1/merchants/${id}/menu/photo-import`;
  const upload = (files: Buffer[], { token = owner, id = merchantId, detail = false, app = ctx.app } = {}) => {
    const boundary = "----pedilo";
    const parts = files.flatMap((f, i) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${i}.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      f,
      Buffer.from("\r\n"),
    ]);
    return app.inject({
      method: "POST",
      url: `${photoUrl(id)}${detail ? "?detail=true" : ""}`,
      headers: { ...bearer(token), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]),
    });
  };
  const usageRows = () => ctx.db.select().from(aiUsage).where(eq(aiUsage.merchantId, merchantId));

  beforeAll(async () => {
    ctx = await createTestContext({}, { menuReader: fakeReader, masterCatalog: catalog });
    admin = await ctx.adminToken();
    owner = (await ctx.tokenFor()).token;
    stranger = (await ctx.tokenFor()).token;
    photo = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#fff" } })
      .withExif({ IFD0: { Copyright: "secreto" } })
      .jpeg()
      .toBuffer();
    const create = async (name: string, rubro: string, commissionCategory: string, taxId: string) => {
      const categoryId = (await req("POST", "/v1/admin/categories", admin, { kind: "MERCHANT", name: rubro, commissionCategory })).json().id;
      return (
        await req("POST", "/v1/merchants", owner, { displayName: name, legalName: "Ana López", taxId, categoryId, contactPhone: "3491 123456" })
      ).json().id as string;
    };
    merchantId = await create("Rotisería", "Gastronomía", "GASTRONOMY", "20-12345678-6");
    kioscoId = await create("Kiosco", "Kiosco", "KIOSK", "20-12345678-6");
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    reads = [];
    searches.length = 0;
    answer = () => [item()];
    await ctx.db.delete(aiUsage);
  });

  it("lee las fotos y devuelve las filas sin tocar el menú", async () => {
    const res = await upload([photo, photo]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      rows: [{ name: "Muzzarella", priceMinor: 950000, section: "Pizzas", description: null, review: null, catalog: null }],
      readsLeft: 9,
    });
    expect((await req("GET", `/v1/merchants/${merchantId}/menu`, owner)).json().products).toEqual([]);
  });

  it("achica las fotos a 2000 px y les saca los metadatos antes de mandarlas", async () => {
    await upload([photo]);
    const meta = await sharp(reads[0]!.images[0]!).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 2000, height: 1000 });
    expect(meta.exif).toBeUndefined();
  });

  it("registra el consumo y deja la lectura auditada", async () => {
    await upload([photo]);
    expect(await usageRows()).toEqual([
      expect.objectContaining({ feature: "menu.photo_import", model: "gpt-6-luna", status: "OK", units: 1, inputTokens: 14_000, outputTokens: 8000, costMicros: 5400 }),
    ]);
    const audit = (await auditRowsFor(ctx.db, merchantId)).filter((a) => a.action === "menu.photo_import");
    expect(audit.at(-1)?.after).toMatchObject({ images: 1, rows: 1, review: 0, model: "gpt-6-luna" });
  });

  it("no acepta más de 6 fotos, ninguna, ni archivos que no son imágenes", async () => {
    expect((await upload(Array(7).fill(photo))).statusCode).toBe(400);
    expect((await upload([])).statusCode).toBe(400);
    expect((await upload([Buffer.from("no soy una foto")])).statusCode).toBe(400);
    expect(reads).toHaveLength(0);
    expect(await usageRows()).toHaveLength(0);
  });

  it("solo el dueño puede usarla", async () => {
    expect((await upload([photo], { token: stranger })).statusCode).toBe(404);
    expect(reads).toHaveLength(0);
  });

  it("un comercio suspendido no puede usarla", async () => {
    await ctx.db.update(merchants).set({ status: "SUSPENDED" }).where(eq(merchants.id, merchantId));
    const res = await upload([photo]);
    await ctx.db.update(merchants).set({ status: "DRAFT" }).where(eq(merchants.id, merchantId));
    expect(res.statusCode).toBe(409);
    expect(reads).toHaveLength(0);
  });

  it("leer con más detalle gasta 3 lecturas del cupo", async () => {
    expect((await upload([photo], { detail: true })).json().readsLeft).toBe(7);
    expect(reads[0]!.detail).toBe(true);
  });

  it("corta al llegar al cupo del día, que cambia el admin y se renueva al otro día", async () => {
    const before = (await req("GET", "/v1/admin/ai/settings", admin)).json();
    expect(before.menuReadsPerDay).toBe(10);
    expect((await req("PUT", "/v1/admin/ai/settings", owner, { menuReadsPerDay: 99 })).statusCode).toBe(403);
    expect((await req("PUT", "/v1/admin/ai/settings", admin, { menuReadsPerDay: 2 })).json().menuReadsPerDay).toBe(2);

    expect((await upload([photo], { detail: true })).statusCode).toBe(429);
    expect((await upload([photo])).json().readsLeft).toBe(1);
    expect((await upload([photo])).json().readsLeft).toBe(0);
    const over = await upload([photo]);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.details.reason).toBe("AI_DAILY_LIMIT");
    expect(reads).toHaveLength(2);

    await ctx.db.update(aiUsage).set({ createdAt: new Date(Date.now() - 25 * 3600 * 1000) });
    expect((await upload([photo])).statusCode).toBe(200);
    await req("PUT", "/v1/admin/ai/settings", admin, { menuReadsPerDay: 10 });
  });

  it("dos lecturas a la vez no pasan el cupo", async () => {
    await req("PUT", "/v1/admin/ai/settings", admin, { menuReadsPerDay: 1 });
    const codes = (await Promise.all([upload([photo]), upload([photo])])).map((r) => r.statusCode).sort();
    await req("PUT", "/v1/admin/ai/settings", admin, { menuReadsPerDay: 10 });
    expect(codes).toEqual([200, 429]);
  });

  it("si el servicio falla, responde 503 y no gasta el cupo", async () => {
    answer = () => {
      throw new MenuReaderError("UPSTREAM", "caído", null);
    };
    const res = await upload([photo]);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("UNAVAILABLE");
    expect((await usageRows())[0]).toMatchObject({ status: "FAILED", units: 0, costMicros: 0 });
  });

  it("si falla después de consumir, registra el gasto y cuenta la lectura", async () => {
    answer = () => {
      throw new MenuReaderError("INCOMPLETE", "cortada", usage);
    };
    expect((await upload([photo])).statusCode).toBe(503);
    expect((await usageRows())[0]).toMatchObject({ status: "FAILED", units: 1, costMicros: 5400 });
  });

  it("informa si está disponible y cuántas lecturas quedan", async () => {
    await upload([photo]);
    expect((await req("GET", photoUrl(), owner)).json()).toEqual({ available: true, readsPerDay: 10, readsLeft: 9, detailReads: 3, maxImages: 6 });
    expect((await req("GET", photoUrl(), stranger)).statusCode).toBe(404);
  });

  it("en un kiosco propone la ficha del catálogo; en una rotisería ni la busca", async () => {
    answer = () => [item({ section: "Bebidas", name: "Coca Cola 1,75 L", price: 4000 }), item({ name: "Alfajor triple", price: 1500 })];
    const rows = (await upload([photo], { id: kioscoId })).json().rows;
    expect(rows[0].catalog).toEqual({ barcode: "7790895007217", name: "Gaseosa Coca-Cola Sabor Original 1,75 Lt", imageUrl: "https://cadena.example/coca.jpg" });
    expect(rows[1].catalog).toBeNull();
    searches.length = 0;
    await upload([photo]);
    expect(searches).toEqual([]);
  });

  it("el admin ve el gasto del mes, total y por comercio", async () => {
    await upload([photo]);
    await upload([photo]);
    await upload([photo], { id: kioscoId });
    const report = (await req("GET", "/v1/admin/ai/usage", admin)).json();
    expect(report).toMatchObject({ calls: 3, failed: 0, costMicros: 16_200 });
    expect(report.byMerchant).toEqual([
      expect.objectContaining({ merchantId, merchantName: "Rotisería", calls: 2, costMicros: 10_800 }),
      expect.objectContaining({ merchantId: kioscoId, calls: 1, costMicros: 5400 }),
    ]);
    expect((await req("GET", "/v1/admin/ai/usage?month=2020-01", admin)).json()).toMatchObject({ month: "2020-01", calls: 0, byMerchant: [] });
    expect((await req("GET", "/v1/admin/ai/usage", owner)).statusCode).toBe(403);
  });

  it("sin la clave de OpenAI no está disponible y responde 503", async () => {
    const off = await createTestContext();
    const { token } = await off.tokenFor();
    const adminOff = await off.adminToken();
    const post = (url: string, t: string, payload: Record<string, unknown>) => off.app.inject({ method: "POST", url, headers: bearer(t), payload });
    const categoryId = (await post("/v1/admin/categories", adminOff, { kind: "MERCHANT", name: "Kiosco" })).json().id;
    const id = (
      await post("/v1/merchants", token, { displayName: "Sin IA", legalName: "Ana López", taxId: "20-12345678-6", categoryId, contactPhone: "3491 123456" })
    ).json().id;
    const status = await off.app.inject({ method: "GET", url: photoUrl(id), headers: bearer(token) });
    expect(status.json().available).toBe(false);
    expect((await upload([photo], { token, id, app: off.app })).statusCode).toBe(503);
    await off.close();
  });

  it("al importar devuelve el id de los productos nuevos, para ponerles la foto", async () => {
    const res = await req("POST", `/v1/merchants/${merchantId}/menu/import`, owner, {
      dryRun: false,
      rows: [{ name: "Fugazzeta", priceMinor: 1000000, section: "Pizzas" }, { name: "Napolitana", priceMinor: 1100000 }],
    });
    const products = (await req("GET", `/v1/merchants/${merchantId}/menu`, owner)).json().products as Array<{ id: string; name: string }>;
    const idOf = (name: string) => products.find((p) => p.name === name)!.id;
    expect(res.json().rows.map((r: { productId: string }) => r.productId)).toEqual([idOf("Fugazzeta"), idOf("Napolitana")]);
  });
});
