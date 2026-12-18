import { readFileSync } from "node:fs";

import { sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bearer, createTestContext, type TestContext } from "./helpers";

/**
 * Nadie entra donde no debe. Recorre el contrato (`openapi.json`): una ruta nueva queda cubierta
 * sola, y si usa un parámetro que no está en `ids`, el test falla hasta que se agregue.
 */

type Schema = Record<string, unknown> & { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema; required?: string[] };
interface Operation {
  parameters?: { name: string; in: string; required?: boolean; schema: Schema }[];
  requestBody?: { content?: Record<string, { schema: Schema }> };
  security?: unknown[];
}
const contract = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8")) as { paths: Record<string, Record<string, Operation>> };
const routes = Object.entries(contract.paths).flatMap(([path, ops]) => Object.entries(ops).map(([method, op]) => ({ path, method: method.toUpperCase(), op })));

const uuid = (kind: string, n: number) => `${kind.repeat(8)}-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Lo de A (1) y lo de B (2). */
const things = (n: number) => ({
  merchantId: uuid("a", n),
  branchId: uuid("b", n),
  zoneId: uuid("c", n),
  closureId: uuid("d", n),
  sectionId: uuid("e", n),
  productId: uuid("f", n),
  orderId: uuid("1", n),
  deliveryId: uuid("2", n),
  claimId: uuid("3", n),
  promotionId: uuid("4", n),
  bannerId: uuid("5", n),
  courierId: uuid("6", n),
  settlementId: uuid("7", n),
  addressId: uuid("8", n),
  attemptId: uuid("9", n),
  ratingId: uuid("9", n),
  // Ya no quedan letras sueltas: dos alternadas.
  campaignId: `abababab-0000-4000-8000-${String(n).padStart(12, "0")}`,
  /** Las rutas de administración nombran `id` a comercios, ciudades y rubros. */
  id: uuid("a", n),
});
const [A, B] = [things(1), things(2)];

/** Un valor que pasa la validación, para llegar hasta el control de permisos. */
function sample(s: Schema | undefined, name = ""): unknown {
  if (!s) return undefined;
  if ("const" in s) return s.const;
  if ("default" in s) return s.default;
  if (Array.isArray(s.enum)) return s.enum[0];
  const union = (s.anyOf ?? s.oneOf ?? s.allOf) as Schema[] | undefined;
  if (union) return sample(union[0], name);
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === "object") return Object.fromEntries((s.required ?? []).map((k) => [k, sample(s.properties?.[k], k)]));
  if (type === "array") return Array.from({ length: Math.max(1, Number(s.minItems ?? 1)) }, () => sample(s.items, name));
  if (type === "integer" || type === "number") return Math.max(Number(s.minimum ?? 1), Number(s.exclusiveMinimum ?? 0) + 1);
  if (type === "boolean") return true;
  if (type === "string") {
    if (s.format === "uuid") return (A as Record<string, string>)[name] ?? (A as Record<string, string>)[name.replace(/s$/, "")] ?? uuid("9", 1);
    if (s.format === "date-time") return new Date(Date.now() + 864e5).toISOString();
    if (s.format === "date") return new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    if (s.format === "email") return "a@b.co";
    if (s.format === "uri") return "https://push.example.com/x";
    if (/phone/i.test(name)) return "3491 555123";
    if (/At$/.test(name) && /pattern/.test(Object.keys(s).join())) return "10:00";
    return "Texto de prueba".padEnd(Number(s.minLength ?? 0), "x").slice(0, Number(s.maxLength ?? 200));
  }
  return null;
}

/** Los que la validación frena con un valor cualquiera: hay que llegar hasta el control de permisos. */
const bodies: Record<string, object> = {
  "PATCH /v1/merchants/{merchantId}": { displayName: "Otro nombre" },
  "PATCH /v1/merchants/{merchantId}/branches/{branchId}": { name: "Otra" },
  "PATCH /v1/merchants/{merchantId}/branches/{branchId}/zones/{zoneId}": { name: "Otra" },
  "PATCH /v1/merchants/{merchantId}/menu/sections/{sectionId}": { name: "Otra" },
  "PUT /v1/merchants/{merchantId}/branches/{branchId}/hours": { ranges: [{ weekday: 1, opensAt: "10:00", closesAt: "12:00" }] },
  "PUT /v1/merchants/{merchantId}/menu/products/{productId}/image/from-catalog": { barcode: "7790000000000" },
  "POST /v1/public/orders/{orderId}/push-token": { expoToken: "ExponentPushToken[abc123]" },
};
/** Sin configurar en los tests, responden eso antes de mirar quién es: su permiso está en los tests de cada módulo. */
const PAYMENTS_OFF = [409];
const unconfigured: Record<string, number[]> = {
  "POST /v1/merchants/{merchantId}/mercadopago/connect": PAYMENTS_OFF,
  "POST /v1/public/orders/{orderId}/wallet-preference": PAYMENTS_OFF,
  "POST /v1/public/orders/{orderId}/payments": PAYMENTS_OFF,
  "GET /v1/public/orders/{orderId}/payment": PAYMENTS_OFF,
  "GET /v1/merchants/{merchantId}/master-catalog/search": [503],
  "POST /v1/merchants/{merchantId}/menu/photo-import": [503],
  "PUT /v1/merchants/{merchantId}/menu/products/{productId}/image/from-catalog": [503],
};

let photo: Buffer;
let ctx: TestContext;
const tokens = {} as Record<"ownerA" | "operatorA" | "ownerB" | "customerA" | "customerB" | "courierA" | "courierB" | "admin", string>;

function call(route: (typeof routes)[number], ids: Record<string, string>, token?: string) {
  let url = route.path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const param = route.op.parameters?.find((p) => p.in === "path" && p.name === name);
    const value = ids[name] ?? (param?.schema.format === "uuid" ? undefined : sample(param?.schema, name));
    if (value === undefined) throw new Error(`Falta «${name}» en things(): ${route.method} ${route.path}`);
    return String(value);
  });
  const query = (route.op.parameters ?? []).filter((p) => p.in === "query" && p.required).map((p) => `${p.name}=${encodeURIComponent(String(sample(p.schema, p.name)))}`);
  if (query.length) url += `?${query.join("&")}`;
  const headers: Record<string, string> = token ? bearer(token) : {};
  for (const p of route.op.parameters ?? []) if (p.in === "header" && p.required) headers[p.name] = "x".repeat(43);
  const key = `${route.method} ${route.path}`;
  if (route.method === "PUT" && /\/(image|images\/\{kind\}|evidence|transfer-receipt)$/.test(route.path)) {
    const payload = Buffer.concat([Buffer.from('--x\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'), photo, Buffer.from("\r\n--x--\r\n")]);
    return ctx.app.inject({ method: "PUT", url, headers: { ...headers, "content-type": "multipart/form-data; boundary=x" }, payload });
  }
  const body = route.op.requestBody?.content?.["application/json"]?.schema;
  const payload = bodies[key] ?? (body && (sample(body) as Record<string, unknown>));
  // Las fechas de ejemplo son todas iguales: que el fin quede después del inicio.
  if (payload && "endsAt" in payload && payload.endsAt) payload.endsAt = new Date(Date.now() + 5 * 864e5).toISOString();
  return ctx.app.inject({ method: route.method as "GET", url, headers, ...(payload && { payload }) });
}

/** Corre todas y junta las que no respondieron lo esperado: se ven todas juntas. */
async function sweep(list: typeof routes, ids: Record<string, string>, token: string | undefined, ok: number[], except: Record<string, number[]> = unconfigured) {
  const wrong: string[] = [];
  for (const route of list) {
    const res = await call(route, ids, token);
    const key = `${route.method} ${route.path}`;
    if (!(except[key] ?? ok).includes(res.statusCode)) wrong.push(`${key} → ${res.statusCode} ${res.body.slice(0, 160)}`);
  }
  return wrong;
}

/** Las medidas y la tarifa de un banner son iguales para todos: no es información de un comercio. */
const sameForAll = { "GET /v1/merchants/{merchantId}/banners/specs": [200] };
/** Quitar de mi equipo a quien no está no cambia nada: responde mi equipo. */
const noop = { "DELETE /v1/merchants/{merchantId}/couriers/{courierId}": [200] };
/** Las ofertas son de toda la ciudad: rechazar una solo la esconde para uno, y tomar una ya tomada da conflicto. */
const cityOffers = { "POST /v1/courier/offers/{deliveryId}/accept": [409], "POST /v1/courier/offers/{deliveryId}/decline": [204] };
/** Pregunta por un dispositivo que el test no registra. */
const noDevice = { "GET /v1/merchants/{merchantId}/push-subscriptions/preferences": [404] };

/** Lo que puede hacer un empleado (OPERATOR); el resto es del dueño. Una ruta nueva obliga a decidir de qué lado va. */
const operatorCanWrite = [
  "PUT /availability",
  "POST /deliveries/{deliveryId}/reoffer",
  "POST /deliveries/{deliveryId}/cancel",
  "POST /deliveries/{deliveryId}/reset-pin",
  "POST /deliveries/{deliveryId}/courier-rating",
  "POST /courier-balances/{courierId}/payments",
  "POST /debt/checkout",
  "POST /orders/{orderId}/transition",
  "POST /orders/{orderId}/payment/difference",
  "POST /orders/{orderId}/payment/confirm",
  "POST /orders/{orderId}/delivery",
  "POST /orders/{orderId}/chat",
  "POST /orders/ack",
  "POST /claims/{claimId}/propose",
  "POST /claims/{claimId}/refunded",
  "POST /claims/{claimId}/messages",
  "POST /live/ticket",
  "POST /push-subscriptions",
  "POST /push-subscriptions/remove",
  "PUT /push-subscriptions/preferences",
  "POST /push-subscriptions/test",
  // Sin configurar en los tests, responden antes de mirar el rol: las tres piden dueño.
  "PUT /menu/products/{productId}/image/from-catalog",
  "POST /menu/photo-import",
  "POST /mercadopago/connect",
];

const merchantRoutes = routes.filter((r) => r.path.startsWith("/v1/merchants/{merchantId}"));
const adminRoutes = routes.filter((r) => r.path.startsWith("/v1/admin"));

beforeAll(async () => {
  ctx = await createTestContext();
  photo = await sharp({ create: { width: 900, height: 450, channels: 3, background: "#c33" } }).jpeg().toBuffer();
  const person = async () => ctx.tokenFor();
  const run = (q: string) => ctx.db.execute(sql.raw(q));
  await run(`insert into cities(id,name,slug,province) values('${uuid("0", 1)}','Tostado','tostado','Santa Fe')`);
  await run(`insert into categories(id,kind,name,slug,commission_category,sort_order) values('${uuid("0", 2)}','MERCHANT','Rubro','rubro','GASTRONOMY',1)`);
  for (const [t, letter] of [[A, "A"], [B, "B"]] as const) {
    const [owner, staff, customer, courier] = [await person(), await person(), await person(), await person()];
    Object.assign(tokens, { [`owner${letter}`]: owner.token, [`customer${letter}`]: customer.token, [`courier${letter}`]: courier.token, ...(letter === "A" && { operatorA: staff.token }) });
    for (const p of [owner, staff, customer, courier]) await run(`insert into users(id,email) values('${p.userId}','${p.userId.slice(0, 8)}@test.pedilo.local')`);
    await run(`insert into customer_profiles(user_id,display_name,phone) values('${customer.userId}','Ana','349155512${t === A ? 1 : 2}')`);
    await run(`insert into customer_addresses(id,user_id,label,line) values('${t.addressId}','${customer.userId}','HOME','Calle 1')`);
    await run(`insert into merchants(id,display_name,legal_name,tax_id,slug,category_id,contact_phone,status,submitted_at) values('${t.merchantId}','C ${letter}','C','2012345678${t === A ? 1 : 2}','c-${letter.toLowerCase()}','${uuid("0", 2)}','3491 555123','APPROVED',now())`);
    await run(`insert into merchant_members(merchant_id,user_id,role) values('${t.merchantId}','${owner.userId}','OWNER'),('${t.merchantId}','${staff.userId}','OPERATOR')`);
    await run(`insert into branches(id,merchant_id,city_id,name,address_line,timezone,accepts_pickup,accepts_delivery) values('${t.branchId}','${t.merchantId}','${uuid("0", 1)}','Central','Calle','America/Argentina/Cordoba',true,true)`);
    await run(`insert into delivery_zones(id,branch_id,name,fee_minor) values('${t.zoneId}','${t.branchId}','Zona',100)`);
    await run(`insert into branch_closures(id,branch_id,starts_on,ends_on,reason) values('${t.closureId}','${t.branchId}',current_date,current_date+1,'VACATION')`);
    await run(`insert into menu_sections(id,merchant_id,name,sort_order) values('${t.sectionId}','${t.merchantId}','S',1)`);
    await run(`insert into products(id,merchant_id,section_id,name,price_minor) values('${t.productId}','${t.merchantId}','${t.sectionId}','P',1000)`);
    await run(`insert into courier_profiles(id,user_id,display_name,phone,vehicle,city_id,status,available) values('${t.courierId}','${courier.userId}','R','3491','MOTO','${uuid("0", 1)}','APPROVED',true)`);
    await run(`insert into merchant_couriers(merchant_id,courier_id) values('${t.merchantId}','${t.courierId}')`);
    await run(`insert into orders(id,code,merchant_id,branch_id,merchant_name,merchant_slug,branch_name,branch_address,status,fulfillment_type,payment_method,payment_status,customer_name,customer_phone,customer_user_id,delivery_zone_name,delivery_address_line,subtotal_minor,delivery_fee_minor,total_minor,idempotency_key,accept_deadline_at) values('${t.orderId}','P-${letter}','${t.merchantId}','${t.branchId}','C','c','Central','Calle','DELIVERED','DELIVERY','CASH','PENDING','Ana','3491','${customer.userId}','Zona','Calle',1000,100,1100,'k${letter}',now())`);
    await run(`insert into deliveries(id,source,order_id,reference,merchant_id,branch_id,city_id,status,pickup_name,pickup_address,dropoff_area,dropoff_address,recipient_name,recipient_phone,package_description,courier_fee_minor,courier_id,assigned_at,picked_up_at) values('${t.deliveryId}','ORDER','${t.orderId}','P-${letter}','${t.merchantId}','${t.branchId}','${uuid("0", 1)}','PICKED_UP','C','C','Z','D','R','1','p',100,'${t.courierId}',now(),now())`);
    await run(`insert into courier_merchant_entries(merchant_id,courier_id,delivery_id,kind,amount_minor,description) values('${t.merchantId}','${t.courierId}','${t.deliveryId}','DELIVERY_FEE',100,'Envío')`);
    await run(`insert into claims(id,order_id,merchant_id,order_code,reason,description,status,merchant_due_at) values('${t.claimId}','${t.orderId}','${t.merchantId}','P','QUALITY','Frío','OPEN',now())`);
    await run(`insert into promotions(id,merchant_id,kind,title,discount_type,value) values('${t.promotionId}','${t.merchantId}','OFFER','Promo','PERCENT',10)`);
    await run(`insert into ad_banners(id,merchant_id,city_id,title,starts_at,ends_at) values('${t.bannerId}','${t.merchantId}','${uuid("0", 1)}','Banner',now(),now()+interval '5 days')`);
    await run(`insert into campaigns(id,city_id,name,title,starts_at,ends_at) values('${t.campaignId}','${uuid("0", 1)}','Camp','Camp',now(),now()+interval '5 days')`);
    await run(`insert into settlements(id,merchant_id,period_start,period_end,total_minor,entry_count,due_at) values('${t.settlementId}','${t.merchantId}',date_trunc('week',now())-interval '7 days',date_trunc('week',now()),100,1,now()+interval '10 days')`);
  }
  tokens.admin = await ctx.adminToken();
});
afterAll(() => ctx.close());

describe("permisos de todas las rutas del contrato", () => {
  it("sin sesión: toda ruta marcada con sesión responde 401", async () => {
    expect(await sweep(routes.filter((r) => r.op.security?.length), A, undefined, [401], {})).toEqual([]);
  });

  it("administración: ni un comercio ni un cliente ni un repartidor", async () => {
    expect(adminRoutes.filter((r) => !r.op.security?.length)).toEqual([]);
    for (const who of ["ownerA", "customerA", "courierA"] as const) expect(await sweep(adminRoutes, A, tokens[who], [403])).toEqual([]);
  });

  it("el dueño de otro comercio, un cliente o un repartidor no entran al comercio", async () => {
    for (const who of ["ownerB", "customerA", "courierA"] as const) expect({ who, wrong: await sweep(merchantRoutes, A, tokens[who], [403, 404], { ...unconfigured, ...sameForAll }) }).toEqual({ who, wrong: [] });
  });

  it("desde mi comercio no toco lo de otro (sus ids en la dirección)", async () => {
    const withIds = merchantRoutes.filter((r) => /\{(?!merchantId|kind)\w+\}/.test(r.path));
    expect(await sweep(withIds, { ...A, merchantId: B.merchantId }, tokens.ownerB, [403, 404], { ...unconfigured, ...noop, "PUT /v1/merchants/{merchantId}/banners/{bannerId}": [400] })).toEqual([]);
  });

  it("desde mi comercio no toco lo de otro (sus ids en los datos)", async () => {
    const mine = `/v1/merchants/${B.merchantId}`;
    const send = (method: "POST" | "PATCH", url: string, payload: object) => ctx.app.inject({ method, url: mine + url, headers: bearer(tokens.ownerB), payload });
    const product = { name: "Nuevo", priceMinor: 1000, variants: [], modifierGroups: [] };
    const promotion = { kind: "OFFER", title: "Promo", discountType: "PERCENT", value: 10 };
    const refused = {
      "mover mis productos a su sección": await send("POST", "/menu/products/bulk", { productIds: [B.productId], action: "move", sectionId: A.sectionId }),
      "pausar sus productos": await send("POST", "/menu/products/bulk", { productIds: [B.productId, A.productId], action: "pause" }),
      "crear un producto en su sección": await send("POST", "/menu/products", { ...product, sectionId: A.sectionId }),
      "pasar un producto a su sección": await send("PATCH", `/menu/products/${B.productId}`, { sectionId: A.sectionId }),
      "un combo con su producto": await send("POST", "/menu/products", { ...product, comboItems: [{ productId: A.productId, quantity: 2 }] }),
      "una promo sobre su producto": await send("POST", "/promotions", { ...promotion, productIds: [A.productId] }),
    };
    expect(Object.entries(refused).filter(([, r]) => ![400, 404].includes(r.statusCode)).map(([what, r]) => `${what} → ${r.statusCode} ${r.body}`)).toEqual([]);
    expect(Object.entries(refused).filter(([, r]) => r.json().error.code === "VALIDATION_ERROR").map(([what, r]) => `${what} → ${r.body}`)).toEqual([]);

    expect((await send("POST", "/orders/ack", { orderIds: [A.orderId] })).json()).toEqual({ acknowledged: 0 });
  });

  it("un empleado atiende pedidos, pero el menú, los datos y la plata son del dueño", async () => {
    const list = merchantRoutes.filter((r) => r.method !== "GET" && !operatorCanWrite.includes(`${r.method} ${r.path.replace("/v1/merchants/{merchantId}", "")}`));
    expect(list.length).toBeGreaterThan(30);
    expect(await sweep(list, A, tokens.operatorA, [403])).toEqual([]);
  });

  it("repartidor: no ve ni cambia el envío de otro", async () => {
    const list = routes.filter((r) => r.path.startsWith("/v1/courier") && /\{\w+\}/.test(r.path));
    expect(await sweep(list, A, tokens.courierB, [403, 404], cityOffers)).toEqual([]);
  });

  it("cliente: no toca direcciones ni pedidos de otro", async () => {
    const list = routes.filter((r) => r.path.startsWith("/v1/customer") && /\{(orderId|addressId)\}/.test(r.path));
    expect(await sweep(list, A, tokens.customerB, [403, 404])).toEqual([]);
  });

  it("pedido: sin su token no se ve ni se cambia nada", async () => {
    const list = routes.filter((r) => r.path.startsWith("/v1/public/orders/{orderId}"));
    for (const token of [undefined, tokens.customerB]) expect(await sweep(list, A, token, [404])).toEqual([]);
  });

  it("control: los ids existen y quien corresponde sí llega", async () => {
    const reads = merchantRoutes.filter((r) => r.method === "GET" && !r.path.endsWith("/live"));
    expect(await sweep(reads, A, tokens.ownerA, [200], { ...unconfigured, ...noDevice })).toEqual([]);
    expect(await sweep(adminRoutes.filter((r) => r.method === "GET" && !/\{/.test(r.path)), A, tokens.admin, [200])).toEqual([]);
  });
});
