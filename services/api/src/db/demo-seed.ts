/**
 * Carga de los datos de demo (`demo-data.ts`). La usa `seed-demo.ts` (CLI) y el test que verifica
 * que el seed siga andando a medida que cambian las reglas.
 *
 * Usa los SERVICIOS de la API (no inserts directos): todo pasa por las mismas validaciones que un
 * alta real. La única excepción es el final del historial: los pedidos se hacen hoy y después se
 * les corre la fecha a los días que dice `daysAgo`, para que los reportes tengan algo que mostrar.
 *
 * Idempotente: comercios por slug, clientes y repartidores por usuario, promos por título y
 * pedidos por su clave de idempotencia. Lo que ya existe se saltea.
 */
import { formatTime, parseTime } from "@pedilo/domain";
import { and, count, eq, sql } from "drizzle-orm";

import { slugify } from "../lib/slug";
import { reviewCourier, registerCourier, getDeliveriesForOrders, acceptOffer, courierUpdateStatus, updateMyCourier, hasCourierProfile, onDeliveryStatusChange } from "../modules/deliveries/service";
import { addCustomerAddress, saveCustomerProfile, type AuthContext } from "../modules/identity/service";
import { approveMerchant, createBranch, createZone, registerMerchant, replaceBranchHours, submitMerchant } from "../modules/merchants/service";
import { createProduct, createSection, getPublicMerchantMenu } from "../modules/menu/service";
import { applyDeliveryEvent, createOrder, requestOrderDelivery, transitionMerchantOrder } from "../modules/orders/service";
import { createPromotion } from "../modules/promotions/service";
import { rateOrder } from "../modules/ratings/service";
import { devUserEmail, devUserId } from "../scripts/dev-users";
import type { Db } from "./client";
import {
  DEMO_COURIERS,
  DEMO_CUSTOMERS,
  DEMO_HISTORY,
  DEMO_MERCHANTS,
  DEMO_ORDERS,
  DEMO_PROMOTIONS,
  type DemoCourier,
  type DemoCustomer,
  type DemoHistoryOrder,
  type DemoItem,
  type DemoMerchant,
} from "./demo-data";
import { categories, cities, customerAddresses, deliveries, merchants, promotions, users } from "./schema";

const TZ_OFFSET = "-03:00";
const pesos = (n: number) => Math.round(n * 100);
const actor = (name: string) => ({ userId: devUserId(name), requestId: "seed-demo" });
const ownerOf = (merchantName: string) => {
  const m = DEMO_MERCHANTS.find((x) => x.name === merchantName);
  if (!m) throw new Error(`Comercio demo inexistente: ${merchantName}`);
  return m.owner;
};

/** CUIT válido a partir de 10 dígitos base (calcula el verificador; si da 10, ajusta la base). */
function cuit(base: string): string {
  const W = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  for (let bump = 0; bump < 10; bump++) {
    const digits = (BigInt(base) + BigInt(bump)).toString().padStart(10, "0");
    const sum = W.reduce((acc, w, i) => acc + w * Number(digits[i]), 0);
    const mod = 11 - (sum % 11);
    const check = mod === 11 ? 0 : mod;
    if (check !== 10) return `${digits}${check}`;
  }
  throw new Error(`No se pudo generar CUIT para ${base}`);
}

/** Si falla, dice en qué pedido demo y en qué paso (el error del servicio solo no alcanza). */
async function withContext<T>(where: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const details = (err as { details?: unknown }).details;
    throw new Error(`Seed demo, ${where}: ${(err as Error).message}${details ? ` ${JSON.stringify(details)}` : ""}`, { cause: err });
  }
}

/** `daysAgo` días atrás a la hora local `hhmm` (Argentina, sin horario de verano). */
function localAt(daysAgo: number, hhmm: string): Date {
  const day = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Cordoba" }).format(day);
  return new Date(`${ymd}T${hhmm}:00${TZ_OFFSET}`);
}

export interface DemoSeedSummary {
  merchants: string[];
  customers: number;
  couriers: number;
  promotions: number;
  liveOrders: number;
  historyOrders: number;
}

export async function seedDemo(db: Db, opts: { orderTokenSecret: string }): Promise<DemoSeedSummary> {
  // Sin la app no hay quien conecte reparto → pedido: se conecta acá (es idempotente).
  onDeliveryStatusChange(applyDeliveryEvent);

  async function ensureUser(name: string, admin = false) {
    await db
      .insert(users)
      .values({ id: devUserId(name), email: devUserEmail(name), ...(admin && { platformRole: "ADMIN" as const }) })
      .onConflictDoUpdate({ target: users.id, set: admin ? { platformRole: "ADMIN" } : { email: devUserEmail(name) } });
  }

  async function ensureBase() {
    await db
      .insert(cities)
      .values([
        { name: "Tostado", slug: "tostado", province: "Santa Fe" },
        { name: "Gálvez", slug: "galvez", province: "Santa Fe" },
      ])
      .onConflictDoNothing({ target: cities.slug });
    const rubros = [
      ["Gastronomía", "gastronomia", "GASTRONOMY", 10],
      ["Kioscos", "kioscos", "KIOSK", 20],
      ["Supermercados", "supermercados", "SUPERMARKET", 30],
      ["Electrónica", "electronica", "ELECTRONICS", 40],
      ["Emprendedores", "emprendedores", "ENTREPRENEUR", 50],
    ] as const;
    await db
      .insert(categories)
      .values(rubros.map(([name, slug, commissionCategory, sortOrder]) => ({ kind: "MERCHANT" as const, name, slug, commissionCategory, sortOrder })))
      .onConflictDoNothing({ target: [categories.kind, categories.slug] });
  }

  async function cityId(slug: string): Promise<string> {
    const [row] = await db.select({ id: cities.id }).from(cities).where(eq(cities.slug, slug));
    if (!row) throw new Error(`No existe la ciudad ${slug}`);
    return row.id;
  }

  async function rubroId(slug: string): Promise<string> {
    const [row] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.kind, "MERCHANT"), eq(categories.slug, slug)));
    if (!row) throw new Error(`No existe el rubro ${slug}`);
    return row.id;
  }

  async function menuOf(merchantName: string) {
    const menu = await getPublicMerchantMenu(db, slugify(merchantName)).catch(() => null);
    if (!menu) throw new Error(`El comercio demo ${merchantName} no está publicado`);
    return menu;
  }

  type Menu = Awaited<ReturnType<typeof menuOf>>;

  function orderItems(menu: Menu, items: DemoItem[]) {
    const products = menu.sections.flatMap((s) => s.products);
    return items.map((it) => {
      const p = products.find((x) => x.name === it.product);
      if (!p) throw new Error(`Producto demo inexistente en ${menu.merchant.slug}: ${it.product}`);
      const variant = it.variant ? p.variants.find((v) => v.name === it.variant) : undefined;
      if (it.variant && !variant) throw new Error(`Variante demo inexistente: ${it.product} / ${it.variant}`);
      const modifiers = (it.options ?? []).map(([name, quantity]) => {
        const m = p.modifierGroups.flatMap((g) => g.modifiers).find((x) => x.name === name);
        if (!m) throw new Error(`Opción demo inexistente: ${it.product} / ${name}`);
        return { modifierId: m.id, quantity };
      });
      return { productId: p.id, variantId: variant?.id ?? null, modifiers, quantity: it.quantity, notes: it.notes ?? null };
    });
  }

  async function seedMerchant(m: DemoMerchant): Promise<"created" | "skipped"> {
    const [existing] = await db.select({ id: merchants.id }).from(merchants).where(eq(merchants.slug, slugify(m.name)));
    if (existing) return "skipped";

    await ensureUser(m.owner);
    const owner = actor(m.owner);
    const merchant = await registerMerchant(
      db,
      {
        displayName: m.name,
        legalName: m.legalName,
        taxId: cuit(m.taxBase),
        categoryId: await rubroId(m.rubro),
        contactPhone: m.phone,
        contactEmail: devUserEmail(m.owner),
      },
      owner,
    );

    if (m.branch) {
      const b = m.branch;
      const branch = await createBranch(
        db,
        merchant.id,
        {
          name: b.name,
          cityId: await cityId(m.city),
          addressLine: b.address,
          addressNotes: b.notes ?? null,
          acceptsPickup: b.pickup,
          acceptsDelivery: b.delivery,
        },
        owner,
      );
      const ranges = b.hours.flatMap(([days, opens, closes]) =>
        days.map((weekday) => ({ weekday, opensAt: formatTime(parseTime(opens)!), closesAt: formatTime(parseTime(closes)!) })),
      );
      await replaceBranchHours(db, merchant.id, branch.id, ranges, owner);
      for (const [name, description, fee, min] of b.zones ?? []) {
        await createZone(db, merchant.id, branch.id, { name, description, feeMinor: pesos(fee), minOrderMinor: pesos(min) }, owner);
      }
    }

    for (const [i, section] of (m.sections ?? []).entries()) {
      const s = await createSection(db, merchant.id, { name: section.name, sortOrder: i * 10 }, owner);
      for (const [j, p] of section.products.entries()) {
        await createProduct(
          db,
          merchant.id,
          {
            name: p.name,
            description: p.description ?? null,
            sectionId: s.id,
            priceMinor: pesos(p.price),
            available: p.available ?? true,
            sortOrder: j,
            variants: (p.variants ?? []).map(([name, price]) => ({ name, priceMinor: pesos(price) })),
            modifierGroups: (p.groups ?? []).map((g) => ({
              name: g.name,
              minSelect: g.min,
              maxSelect: g.max,
              modifiers: g.options.map(([name, price, maxQuantity]) => ({ name, priceDeltaMinor: pesos(price), maxQuantity: maxQuantity ?? 1 })),
            })),
          },
          owner,
        );
      }
    }

    if (m.status !== "DRAFT") await submitMerchant(db, merchant.id, owner);
    if (m.status === "APPROVED") await approveMerchant(db, merchant.id, actor("ignacio"));
    return "created";
  }

  const authFor = (user: string): AuthContext => ({
    userId: devUserId(user),
    email: devUserEmail(user),
    phone: null,
    platformRole: null,
    status: "ACTIVE" as AuthContext["status"],
  });

  async function seedCustomer(c: DemoCustomer): Promise<boolean> {
    await ensureUser(c.user);
    const auth = authFor(c.user);
    await saveCustomerProfile(db, auth, { displayName: c.name, phone: c.phone });
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(customerAddresses).where(eq(customerAddresses.userId, auth.userId));
    if (n > 0) return false;
    for (const a of c.addresses) {
      await addCustomerAddress(db, auth, { label: a.label, name: a.name ?? null, line: a.line, notes: a.notes ?? null, location: a.location });
    }
    return true;
  }

  async function seedCourier(c: DemoCourier): Promise<boolean> {
    await ensureUser(c.user);
    const userId = devUserId(c.user);
    if (await hasCourierProfile(db, userId)) return false;
    const courier = await registerCourier(db, userId, {
      displayName: c.name,
      phone: c.phone,
      vehicle: c.vehicle,
      cityId: await cityId(c.city),
      minFeeMinor: pesos(c.minFee ?? 0),
    });
    if (c.status !== "PENDING_REVIEW") {
      // Suspender solo se puede sobre uno aprobado: primero se aprueba.
      await reviewCourier(db, courier.id, "APPROVED", null, actor("ignacio"));
      if (c.status === "SUSPENDED") await reviewCourier(db, courier.id, "SUSPENDED", c.reason ?? "Suspendido", actor("ignacio"));
      else if (c.available) await updateMyCourier(db, userId, { available: true });
    }
    return true;
  }

  async function seedPromotions(): Promise<number> {
    let created = 0;
    for (const p of DEMO_PROMOTIONS) {
      const menu = await menuOf(p.merchant);
      const [exists] = await db
        .select({ id: promotions.id })
        .from(promotions)
        .where(and(eq(promotions.merchantId, menu.merchant.id), eq(promotions.title, p.title)));
      if (exists) continue;
      const products = menu.sections.flatMap((s) => s.products);
      const productIds = p.products?.map((name) => {
        const found = products.find((x) => x.name === name);
        if (!found) throw new Error(`Producto demo inexistente en promo: ${name}`);
        return found.id;
      });
      await createPromotion(
        db,
        menu.merchant.id,
        {
          kind: p.kind,
          code: p.code ?? null,
          title: p.title,
          discountType: p.discountType,
          value: p.discountType === "FIXED" ? pesos(p.value) : p.value,
          productIds: productIds ?? null,
          minSubtotalMinor: pesos(p.minSubtotal ?? 0),
          maxDiscountMinor: p.maxDiscount ? pesos(p.maxDiscount) : null,
          perCustomerLimit: p.perCustomerLimit ?? null,
        },
        actor(ownerOf(p.merchant)),
      );
      created++;
    }
    return created;
  }

  /** Pide repartidor, y si hay uno asignado, lo hace aceptar y avanzar hasta `until`. */
  async function dispatch(merchantId: string, orderId: string, ownerUserId: string, opts: { courier?: string; until?: "ASSIGNED" | "PICKED_UP" | "DELIVERED"; key: string }) {
    await requestOrderDelivery(db, merchantId, orderId, { offerMinutes: 120 }, ownerUserId);
    if (!opts.courier) return;
    const delivery = (await getDeliveriesForOrders(db, [orderId])).get(orderId);
    if (!delivery) throw new Error("No se creó el reparto");
    const courierUserId = devUserId(opts.courier);
    await acceptOffer(db, courierUserId, delivery.id);
    if (opts.until === "ASSIGNED") return;
    await courierUpdateStatus(db, courierUserId, delivery.id, { to: "PICKED_UP" as never, eventId: `${opts.key}-picked-up` });
    if (opts.until === "PICKED_UP") return;
    const [row] = await db.select({ pin: deliveries.dropoffPin }).from(deliveries).where(eq(deliveries.id, delivery.id));
    await courierUpdateStatus(db, courierUserId, delivery.id, { to: "DELIVERED" as never, eventId: `${opts.key}-delivered`, pin: row?.pin ?? null });
  }

  /** Hora fija dentro del horario de "La Esquina" (hoy 20:30 en Argentina), para poder crear pedidos a cualquier hora. */
  const tonightAt2030 = () => localAt(0, "20:30");

  async function seedLiveOrders(): Promise<number> {
    const menu = await menuOf("La Esquina de Tostado");
    const branch = menu.merchant.branches[0]!;
    const owner = devUserId("esquina");
    let created = 0;

    for (const o of DEMO_ORDERS) {
      const zone = o.delivery ? branch.zones.find((z) => z.name === o.delivery!.zone) : undefined;
      const result = await createOrder(
        db,
        {
          merchantSlug: menu.merchant.slug,
          branchId: branch.id,
          fulfillmentType: o.delivery ? "DELIVERY" : "PICKUP",
          ...(o.delivery && { deliveryZoneId: zone?.id, deliveryAddress: { line: o.delivery.address, notes: o.delivery.notes ?? null } }),
          customer: { name: o.customer[0], phone: o.customer[1] },
          items: orderItems(menu, o.items),
        },
        o.key,
        { secret: opts.orderTokenSecret, now: tonightAt2030() },
      );
      if (result.replayed) continue;
      created++;
      for (const to of o.advance) {
        await withContext(`${o.key} → ${to}`, () => transitionMerchantOrder(db, menu.merchant.id, result.order.id, to as never, null, owner));
      }
      if (o.dispatch) {
        await dispatch(menu.merchant.id, result.order.id, owner, {
          key: o.key,
          ...(o.dispatch !== "OFFER" && { courier: o.dispatch.courier, until: o.dispatch.status }),
        });
      }
    }
    return created;
  }

  /** Corre las fechas del pedido (y su reparto y calificación) para que parezca hecho en `placedAt`. */
  async function backdate(orderId: string, placedAt: Date) {
    const at = placedAt.toISOString();
    await db.execute(sql`
      UPDATE order_events e SET created_at = ${at}::timestamptz + (r.n - 1) * interval '9 minutes'
      FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM order_events WHERE order_id = ${orderId}) r
      WHERE e.id = r.id`);
    await db.execute(sql`
      UPDATE orders SET created_at = ${at}::timestamptz,
        accept_deadline_at = CASE WHEN accept_deadline_at IS NULL THEN NULL ELSE ${at}::timestamptz + interval '10 minutes' END,
        updated_at = (SELECT max(created_at) FROM order_events WHERE order_id = ${orderId})
      WHERE id = ${orderId}`);
    await db.execute(sql`
      UPDATE delivery_events e SET created_at = ${at}::timestamptz + interval '15 minutes' + (r.n - 1) * interval '6 minutes'
      FROM (
        SELECT de.id, row_number() OVER (PARTITION BY de.delivery_id ORDER BY de.created_at, de.id) AS n
        FROM delivery_events de JOIN deliveries d ON d.id = de.delivery_id WHERE d.order_id = ${orderId}
      ) r
      WHERE e.id = r.id`);
    await db.execute(sql`
      UPDATE deliveries d SET
        created_at = ${at}::timestamptz + interval '15 minutes',
        updated_at = (SELECT max(created_at) FROM delivery_events WHERE delivery_id = d.id),
        assigned_at = (SELECT max(created_at) FROM delivery_events WHERE delivery_id = d.id AND to_status = 'ASSIGNED'),
        picked_up_at = (SELECT max(created_at) FROM delivery_events WHERE delivery_id = d.id AND to_status = 'PICKED_UP'),
        delivered_at = (SELECT max(created_at) FROM delivery_events WHERE delivery_id = d.id AND to_status = 'DELIVERED')
      WHERE d.order_id = ${orderId}`);
    await db.execute(sql`UPDATE merchant_ratings SET created_at = ${at}::timestamptz + interval '90 minutes' WHERE order_id = ${orderId}`);
  }

  async function seedHistoryOrder(h: DemoHistoryOrder): Promise<boolean> {
    const menu = await menuOf(h.merchant);
    const branch = menu.merchant.branches[0]!;
    const owner = devUserId(ownerOf(h.merchant));
    const customer = DEMO_CUSTOMERS.find((c) => c.user === h.customer);
    if (!customer) throw new Error(`Cliente demo inexistente: ${h.customer}`);
    const address = h.delivery ? customer.addresses.find((a) => a.label === h.delivery!.address) : undefined;
    if (h.delivery && !address) throw new Error(`El cliente ${h.customer} no tiene dirección ${h.delivery.address}`);
    const zone = h.delivery ? branch.zones.find((z) => z.name === h.delivery!.zone) : undefined;
    if (h.delivery && !zone) throw new Error(`Zona demo inexistente: ${h.delivery.zone}`);

    // Si ese día el comercio no abre (p. ej. lunes), se corre al día anterior.
    let result: Awaited<ReturnType<typeof createOrder>> | undefined;
    let placedAt = localAt(h.daysAgo, h.at);
    for (let back = 0; back < 3 && !result; back++) {
      placedAt = localAt(h.daysAgo + back, h.at);
      try {
        result = await createOrder(
          db,
          {
            merchantSlug: menu.merchant.slug,
            branchId: branch.id,
            fulfillmentType: h.delivery ? "DELIVERY" : "PICKUP",
            ...(h.delivery && {
              deliveryZoneId: zone!.id,
              deliveryAddress: { line: address!.line, notes: address!.notes ?? null, location: address!.location },
            }),
            customer: { name: customer.name, phone: customer.phone },
            items: orderItems(menu, h.items),
          },
          h.key,
          { secret: opts.orderTokenSecret, now: placedAt, customerUserId: devUserId(h.customer) },
        );
      } catch (err) {
        if ((err as { details?: { reason?: string } }).details?.reason !== "BRANCH_CLOSED") throw err;
      }
    }
    if (!result) throw new Error(`No se pudo crear el pedido demo ${h.key}: el comercio está cerrado a esa hora`);
    if (result.replayed) return false;
    const orderId = result.order.id;
    const go = (to: string, reason: string | null = null) =>
      withContext(`${h.key} → ${to}`, () => transitionMerchantOrder(db, menu.merchant.id, orderId, to as never, reason, owner));

    if (h.end === "REJECTED") {
      await go("REJECTED", h.reason ?? "No podemos tomarlo");
    } else if (h.end === "CANCELLED") {
      await go("ACCEPTED");
      await go("CANCELLED", h.reason ?? "No podemos prepararlo");
    } else {
      await go("ACCEPTED"); // lo antes posible: pasa solo a «en preparación»
      if (h.delivery) {
        await go("READY");
        await dispatch(menu.merchant.id, orderId, owner, { key: h.key, courier: h.delivery.courier, until: "DELIVERED" });
      } else {
        for (const to of ["READY", "PICKED_UP"]) await go(to);
      }
      if (h.rating) await rateOrder(db, orderId, devUserId(h.customer), { stars: h.rating[0], comment: h.rating[1] ?? null });
    }
    await backdate(orderId, placedAt);
    return true;
  }

  await ensureBase();
  await ensureUser("ignacio", true);
  const merchantLines: string[] = [];
  for (const m of DEMO_MERCHANTS) {
    const r = await seedMerchant(m);
    merchantLines.push(`  ${r === "created" ? "✓" : "·"} ${m.name} (${m.status}) — dueño: ${m.owner}`);
  }
  let customers = 0;
  for (const c of DEMO_CUSTOMERS) if (await seedCustomer(c)) customers++;
  let couriers = 0;
  for (const c of DEMO_COURIERS) if (await seedCourier(c)) couriers++;
  const promos = await seedPromotions();
  const liveOrders = await seedLiveOrders();
  let historyOrders = 0;
  for (const h of DEMO_HISTORY) if (await seedHistoryOrder(h)) historyOrders++;

  return { merchants: merchantLines, customers, couriers, promotions: promos, liveOrders, historyOrders };
}

