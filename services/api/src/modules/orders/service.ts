import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

import {
  canTransitionOrder,
  customerCanCancel,
  type EtaStage,
  estimateArrival,
  isEtaLate,
  FulfillmentType,
  isOrderFinal,
  type OrderOutcome,
  orderOutcome,
  ACTIVE_COURIER_STATUSES,
  DeliveryStatus,
  distanceMeters,
  buildDeliveryNotes,
  isSchedulableSlot,
  MAX_DROPOFF_DISTANCE_M,
  zonesForDropoff,
  orderStatusForDeliveryStatus,
  type OpeningRange,
  parseTime,
  paymentStateMachine,
  scheduleSlots,
  merchantOrderActions,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  type PricedProduct,
  priceSelection,
  splitMerchantDiscount,
  FREE_DELIVERY_LABEL,
  autoCourierOffer,
} from "@pedilo/domain";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, max, notInArray, or, sql } from "drizzle-orm";

import type { Db, DbOrTx, Tx } from "../../db/client";
import type { OrderLimits } from "../../config";
import { AppError, badRequest, conflict, isUniqueViolation, notFound, tooManyRequests } from "../../lib/errors";
import { publishLive } from "../../lib/live-events";
import { media, mediaPath, mediaUrl, processImage } from "../../lib/media";
import { getProductsForOrder } from "../menu/service";
import { trackOrderStatus } from "./analytics";
import { enqueueOrderEmail, type OrderEmailKind } from "../notifications/email";
import { enqueueNotification, enqueueOrderPlaced, saveCustomerPushToken, skipPendingNotifications } from "../notifications/service";
import { isMerchantBanner } from "../ads/service";
import { isCampaign } from "../campaigns/service";
import { type Actor, recordAudit } from "../audit/service";
import { auditLogs } from "../audit/schema";
import { accrueOrderCommission, accrueServiceFee, creditPlatformPromotion, currentServiceFee } from "../billing/service";
import { assertOfflineOrderCredit } from "../billing/settlements";
import {
  cancelDeliveriesForOrder,
  markPickupReady,
  DEFAULT_OFFER_MINUTES,
  type DeliveryDto,
  type DeliveryStatusEvent,
  getCustomerDeliveryInfo,
  getDeliveriesForOrders,
  lastDeliveryChange,
  orderIdsPickedUpByCourier,
  requestDelivery,
} from "../deliveries/service";
import { merchantCouriers } from "../deliveries/schema";
import { customerProfiles } from "../identity/schema";
import { branches, merchants } from "../merchants/schema";
import {
  activeDelayMinutes,
  findApprovedMerchantBySlug,
  getBranchSummary,
  getMerchantAccess,
  activeStrikes,
  getMerchantNames,
  getTransferDetails,
  type PublicBranchDto,
} from "../merchants/service";
import {
  isPlatformCouponCode,
  type OrderPlatformPromotion,
  redeemPlatformPromotion,
  resolvePlatformPromotion,
  reversePlatformPromotion,
} from "../promotions/platform";
import { isMerchantOffer, phoneKey, redeemPromotion, resolveOrderPromotion, reverseOrderPromotion, samePhone } from "../promotions/service";
import {
  LeakCheckAnswer,
  type OrderActorType,
  orderEvents,
  type OrderEventRow,
  orderItemOptions,
  type OrderItemOptionRow,
  orderItems,
  type OrderItemRow,
  type OrderRow,
  orders,
  OrderSourceKind,
  type TransferDetails,
} from "./schema";

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export interface OrderDto {
  id: string;
  code: string;
  merchant: { id: string; slug: string; name: string };
  branch: { id: string; name: string; address: string };
  status: OrderStatus;
  statusReason: string | null;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  customer: { name: string; phone: string };
  recipient: { name: string; phone: string } | null;
  delivery: {
    zoneName: string;
    addressLine: string;
    addressNotes: string | null;
    /** Punto que marcó el cliente en el mapa, si lo marcó (ADR 0023). */
    location: { lat: number; lng: number } | null;
  } | null;
  notes: string | null;
  /** Efectivo: con cuánto paga el cliente (para el vuelto); null = no lo dijo (ADR 0037). */
  cashPaysWithMinor: number | null;
  /** El cliente confirmó ser mayor de 18 (pedido con productos +18). */
  ageConfirmed: boolean;
  /**
   * Control de fugas (ADR 0038): solo si el comercio canceló o rechazó. `askableUntil` = hasta cuándo
   * el cliente puede contestar si se lo entregaron igual (null si ya contestó o pasó el plazo).
   * El comercio no lo ve.
   */
  leakCheck: { answer: LeakCheckAnswer | null; askableUntil: string | null } | null;
  items: Array<{
    id: string;
    productId: string | null;
    productName: string;
    variantId: string | null;
    variantName: string | null;
    unitPriceMinor: number;
    quantity: number;
    totalMinor: number;
    notes: string | null;
    /** Combo (ADR 0046): lo que trae; vacío si no es combo. */
    comboItems: Array<{ name: string; quantity: number }>;
    options: Array<{ modifierId: string | null; groupName: string; name: string; quantity: number; priceDeltaMinor: number }>;
  }>;
  subtotalMinor: number;
  /** Descuento de una promo del comercio (ADR 0030). */
  discountMinor: number;
  /** Promo aplicada: título, «20% off» y el código si fue un cupón. */
  /** `freeDelivery`: el descuento del comercio es el envío. */
  promotion: { title: string; label: string; code: string | null; freeDelivery: boolean } | null;
  /** Promo de Voyya (ADR 0047): se suma a la del comercio; la paga Voyya. */
  platformDiscountMinor: number;
  platformPromotion: { title: string; label: string; code: string | null } | null;
  deliveryFeeMinor: number;
  /** Tarifa de servicio de Voyya (ADR 0049); 0 en pedidos anteriores o durante el piloto. */
  serviceFeeMinor: number;
  totalMinor: number;
  events: Array<{ fromStatus: OrderStatus | null; toStatus: OrderStatus; actorType: OrderActorType; reason: string | null; createdAt: string }>;
  /** Hasta cuándo el comercio puede aceptarlo (null en pedidos viejos). */
  acceptDeadlineAt: string | null;
  /** Hora estimada de llegada o de retiro (ADR 0057); null si ya terminó o espera el pago. */
  eta: { from: string; to: string; late: boolean } | null;
  /** Cuándo el comercio lo vio por primera vez (null = la alarma sigue sonando). */
  acknowledgedAt: string | null;
  /** Pedido programado: inicio de la franja (null = lo antes posible). */
  scheduledFor: string | null;
  /** Datos para transferir (solo con pago por transferencia). */
  transfer: TransferDetails | null;
  /** Cuándo el comercio confirmó que cobró o que le llegó la transferencia. */
  paymentConfirmedAt: string | null;
  /** Comprobante de la transferencia que subió el cliente (opcional, ADR 0043). */
  transferReceipt: { url: string; uploadedAt: string } | null;
  /** Comisión Voyya congelada al crear (ADR 0012). Solo la ven el comercio y el admin. */
  commission: {
    amountMinor: number;
    basisMinor: number;
    plan: string;
    pricingVersionId: string;
    capMinor: number | null;
    capApplied: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

function toOrderDto(
  o: OrderRow,
  items: OrderItemRow[],
  options: OrderItemOptionRow[],
  events: OrderEventRow[],
): OrderDto {
  return {
    id: o.id,
    code: o.code,
    merchant: { id: o.merchantId, slug: o.merchantSlug, name: o.merchantName },
    branch: { id: o.branchId, name: o.branchName, address: o.branchAddress },
    status: o.status,
    statusReason: o.statusReason,
    fulfillmentType: o.fulfillmentType,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    customer: { name: o.customerName, phone: o.customerPhone },
    recipient: o.recipient,
    delivery:
      o.fulfillmentType === FulfillmentType.DELIVERY && o.deliveryAddressLine && o.deliveryZoneName
        ? {
            zoneName: o.deliveryZoneName,
            addressLine: o.deliveryAddressLine,
            addressNotes: o.deliveryAddressNotes,
            location: o.deliveryLat !== null && o.deliveryLng !== null ? { lat: o.deliveryLat, lng: o.deliveryLng } : null,
          }
        : null,
    notes: o.notes,
    cashPaysWithMinor: o.cashPaysWithMinor,
    ageConfirmed: o.ageConfirmed,
    items: items
      .filter((i) => i.orderId === o.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((i) => ({
        id: i.id,
        productId: i.productId,
        productName: i.productName,
        variantId: i.variantId,
        variantName: i.variantName,
        unitPriceMinor: i.unitPriceMinor,
        quantity: i.quantity,
        totalMinor: i.totalMinor,
        notes: i.notes,
        comboItems: i.comboItems ?? [],
        options: options
          .filter((op) => op.orderItemId === i.id)
          .map((op) => ({ modifierId: op.modifierId, groupName: op.groupName, name: op.name, quantity: op.quantity, priceDeltaMinor: op.priceDeltaMinor })),
      })),
    subtotalMinor: o.subtotalMinor,
    discountMinor: o.discountMinor,
    promotion: o.promotionLabel
      ? { title: o.promotionTitle ?? o.promotionLabel, label: o.promotionLabel, code: o.couponCode, freeDelivery: o.promotionLabel === FREE_DELIVERY_LABEL }
      : null,
    platformDiscountMinor: o.platformDiscountMinor,
    platformPromotion: o.platformPromotionLabel
      ? { title: o.platformPromotionTitle ?? o.platformPromotionLabel, label: o.platformPromotionLabel, code: o.platformCouponCode }
      : null,
    deliveryFeeMinor: o.deliveryFeeMinor,
    serviceFeeMinor: o.serviceFeeMinor,
    totalMinor: o.totalMinor,
    events: events
      .filter((e) => e.orderId === o.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((e) => ({
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        actorType: e.actorType,
        reason: e.reason,
        createdAt: e.createdAt.toISOString(),
      })),
    acceptDeadlineAt: o.acceptDeadlineAt?.toISOString() ?? null,
    eta: etaOf(o, new Date()),
    acknowledgedAt: o.acknowledgedAt?.toISOString() ?? null,
    scheduledFor: o.scheduledFor?.toISOString() ?? null,
    transfer: o.paymentMethod === PaymentMethod.TRANSFER ? o.transferDetails : null,
    paymentConfirmedAt: o.paymentConfirmedAt?.toISOString() ?? null,
    transferReceipt:
      o.transferReceiptPath && o.transferReceiptAt
        ? { url: mediaUrl(o.transferReceiptPath)!, uploadedAt: o.transferReceiptAt.toISOString() }
        : null,
    commission:
      o.commissionMinor !== null && o.commissionBasisMinor !== null && o.commissionPlan && o.pricingVersionId
        ? {
            amountMinor: o.commissionMinor,
            basisMinor: o.commissionBasisMinor,
            plan: o.commissionPlan,
            pricingVersionId: o.pricingVersionId,
            capMinor: o.commissionDetail?.capMinor ?? null,
            capApplied: o.commissionDetail?.capApplied ?? false,
          }
        : null,
    leakCheck: leakCheckOf(o, events.filter((e) => e.orderId === o.id)),
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

/** Control de fugas (ADR 0038): cuánto esperar para preguntar y hasta cuándo se puede contestar. */
export const LEAK_CHECK = { delayMinutes: 60, windowDays: 7 } as const;

/** El evento en que el comercio canceló o rechazó el pedido, si lo hubo. */
// --- Hora estimada de llegada (ADR 0057) ---

/** En qué etapa queda el pedido para estimar; los demás estados no la cambian. */
const ETA_STAGE: Partial<Record<OrderStatus, EtaStage>> = {
  PLACED: "KITCHEN",
  ACCEPTED: "KITCHEN",
  READY: "READY",
  READY_FOR_PICKUP: "READY",
  PICKED_UP_BY_COURIER: "ON_THE_WAY",
};

function etaOf(o: OrderRow, now: Date): OrderDto["eta"] {
  if (!o.etaFrom || !o.etaTo || isOrderFinal(o.status) || o.status === OrderStatus.PENDING_PAYMENT) return null;
  const window = { from: o.etaFrom, to: o.etaTo };
  return {
    from: o.etaFrom.toISOString(),
    to: o.etaTo.toISOString(),
    late: isEtaLate(window, o.etaPromisedTo ?? o.etaTo, now),
  };
}

/** Franja nueva para la etapa; la primera que se calcula queda como la prometida. */
function etaColumns(
  o: Pick<OrderRow, "fulfillmentType" | "scheduledFor" | "etaPromisedTo">,
  stage: EtaStage,
  prepMinutes: number | null,
  now: Date,
) {
  const w = estimateArrival({ now, stage, fulfillment: o.fulfillmentType, prepMinutes, scheduledFor: o.scheduledFor });
  return { etaFrom: w.from, etaTo: w.to, etaPromisedTo: o.etaPromisedTo ?? w.to };
}

/** Minutos de preparación del comercio ahora, con la demora de la pausa (ADR 0056). */
async function prepMinutesNow(tx: DbOrTx, merchantId: string, now: Date): Promise<number | null> {
  const [m] = await tx
    .select({ prepMinutes: merchants.prepMinutes, delayMinutes: merchants.delayMinutes, delayUntil: merchants.delayUntil })
    .from(merchants)
    .where(eq(merchants.id, merchantId));
  if (!m || m.prepMinutes === null) return null;
  return m.prepMinutes + activeDelayMinutes(m, now);
}

function merchantCancelEvent(events: OrderEventRow[]): OrderEventRow | undefined {
  return events.find((e) => e.actorType === "MERCHANT" && (e.toStatus === OrderStatus.REJECTED || e.toStatus === OrderStatus.CANCELLED));
}

function leakCheckOf(o: OrderRow, events: OrderEventRow[], now = new Date()): OrderDto["leakCheck"] {
  const cancel = merchantCancelEvent(events);
  if (!cancel) return null;
  const until = new Date(cancel.createdAt.getTime() + LEAK_CHECK.windowDays * 24 * 60 * 60 * 1000);
  return {
    answer: o.leakCheckAnswer,
    askableUntil: o.leakCheckAnswer === null && until > now ? until.toISOString() : null,
  };
}

async function loadOrders(db: DbOrTx, rows: OrderRow[]): Promise<OrderDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [items, events] = await Promise.all([
    db.select().from(orderItems).where(inArray(orderItems.orderId, ids)),
    db.select().from(orderEvents).where(inArray(orderEvents.orderId, ids)),
  ]);
  const options = items.length
    ? await db.select().from(orderItemOptions).where(inArray(orderItemOptions.orderItemId, items.map((i) => i.id)))
    : [];
  return rows.map((r) => toOrderDto(r, items, options, events));
}

export async function loadOrder(db: DbOrTx, id: string): Promise<OrderDto> {
  const [row] = await db.select().from(orders).where(eq(orders.id, id));
  if (!row) throw notFound("Pedido");
  const [dto] = await loadOrders(db, [row]);
  return dto!;
}

// ---------------------------------------------------------------------------
// Token de seguimiento (ADR 0007)
// ---------------------------------------------------------------------------

export function trackingToken(secret: string, orderId: string): string {
  return createHmac("sha256", secret).update(`order:${orderId}`).digest("base64url");
}

export function assertTrackingToken(secret: string, orderId: string, token: string | undefined) {
  const expected = Buffer.from(trackingToken(secret, orderId));
  const given = Buffer.from(token ?? "");
  // Mismo 404 que un pedido inexistente: no se revela si el id existe.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw notFound("Pedido");
}

/** Plazo por defecto para que el comercio acepte un pedido (configurable con ORDER_ACCEPT_TIMEOUT_MINUTES). */
export const DEFAULT_ACCEPT_TIMEOUT_MS = 15 * 60 * 1000;

/** Programados: el comercio tiene hasta 30 min antes de la franja para aceptar (ADR 0011). */
export const SCHEDULED_ACCEPT_MARGIN_MS = 30 * 60 * 1000;

/**
 * Plazo para aceptar. Inmediato: ahora + timeout. Programado: hasta 30 min antes de la franja,
 * pero nunca menos que el timeout normal ni después del inicio de la franja.
 */
function acceptDeadline(now: Date, timeoutMs: number, scheduledFor: Date | null): Date {
  const normal = now.getTime() + timeoutMs;
  if (!scheduledFor) return new Date(normal);
  const slot = scheduledFor.getTime();
  return new Date(Math.min(slot, Math.max(normal, slot - SCHEDULED_ACCEPT_MARGIN_MS)));
}

function branchRanges(b: Pick<PublicBranchDto, "hours">): OpeningRange[] {
  return b.hours.map((h) => ({ weekday: h.weekday, opensAt: parseTime(h.opensAt) ?? 0, closesAt: parseTime(h.closesAt) ?? 0 }));
}

/** Estados que no ocupan cupo en una franja. */
const RELEASES_SLOT: OrderStatus[] = [OrderStatus.REJECTED, OrderStatus.CANCELLED, OrderStatus.EXPIRED];

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function orderCode(): string {
  let s = "";
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `P-${s}`;
}

// ---------------------------------------------------------------------------
// Crear pedido
// ---------------------------------------------------------------------------

export interface CreateOrderInput {
  merchantSlug: string;
  branchId: string;
  fulfillmentType: FulfillmentType;
  deliveryZoneId?: string | undefined;
  deliveryAddress?:
    | { line: string; notes?: string | null | undefined; location?: { lat: number; lng: number } | null | undefined }
    | undefined;
  customer: { name: string; phone: string };
  recipient?: { name: string; phone: string } | null | undefined;
  notes?: string | null | undefined;
  /** Cupón del comercio (ADR 0030). Sin cupón, se aplica sola la mejor oferta vigente. */
  couponCode?: string | null | undefined;
  /** Efectivo por defecto. */
  paymentMethod?: "CASH" | "TRANSFER" | "MERCADO_PAGO" | undefined;
  /** Efectivo: con cuánto paga, para el vuelto (ADR 0037). Tiene que cubrir el total. */
  cashPaysWithMinor?: number | null | undefined;
  /** El cliente confirma ser mayor de 18; obligatorio si el pedido tiene productos +18 (ADR 0037). */
  ageConfirmed?: boolean | undefined;
  /** Inicio de la franja (ISO). Sin esto, lo antes posible. */
  scheduledFor?: string | undefined;
  /** Banner u oferta que el cliente tocó antes de pedir (ADR 0050). Se ignora si no es de este comercio. */
  source?: { kind: OrderSourceKind; id: string } | undefined;
  items: Array<{
    productId: string;
    variantId?: string | null | undefined;
    modifiers: Array<{ modifierId: string; quantity: number }>;
    quantity: number;
    notes?: string | null | undefined;
  }>;
}

export interface CreateOrderResult {
  order: OrderDto;
  trackingToken: string;
  /** true si la misma Idempotency-Key ya había creado este pedido. */
  replayed: boolean;
}

/**
 * Crea el pedido recalculando todo en el servidor: el comercio tiene que estar aprobado, la
 * sucursal abierta (o la franja programada válida y con cupo), la forma de entrega y el medio de
 * pago disponibles, cada producto válido según `priceSelection` y, con envío, el subtotal tiene
 * que alcanzar el pedido mínimo de la zona.
 */
export async function createOrder(
  db: Db,
  input: CreateOrderInput,
  idempotencyKey: string,
  opts: {
    secret: string;
    now?: Date;
    customerUserId?: string | null;
    acceptTimeoutMs?: number;
    limits?: Pick<OrderLimits, "maxActivePerPhone" | "maxDailyPerPhone">;
  },
): Promise<CreateOrderResult> {
  const existing = await findByIdempotencyKey(db, idempotencyKey, opts.customerUserId ?? null);
  if (existing) return { order: existing, trackingToken: trackingToken(opts.secret, existing.id), replayed: true };

  if (input.recipient && input.fulfillmentType !== FulfillmentType.DELIVERY) {
    throw badRequest("Los datos de quien recibe solo se usan en pedidos con envío", { field: "recipient" });
  }

  const merchant = await findApprovedMerchantBySlug(db, input.merchantSlug, opts.now ?? new Date());
  if (!merchant) throw notFound("Comercio");
  if (opts.limits) await assertPhoneLimits(db, merchant.id, input.customer.phone, opts.limits, opts.now ?? new Date());
  const now = opts.now ?? new Date();
  const branch = merchant.branches.find((b) => b.id === input.branchId);
  if (!branch) throw badRequest("Sucursal inválida", { field: "branchId" });
  const source = await resolveSource(db, input.source, merchant.id);

  let scheduledFor: Date | null = null;
  if (input.scheduledFor) {
    scheduledFor = new Date(input.scheduledFor);
    if (!branch.scheduling.enabled) {
      throw conflict("Este comercio no acepta pedidos programados", { reason: "SCHEDULING_DISABLED" });
    }
    if (
      Number.isNaN(scheduledFor.getTime()) ||
      !isSchedulableSlot(branchRanges(branch), branch.timezone, now, { ...branch.scheduling, closures: branch.closures }, scheduledFor)
    ) {
      throw conflict("Ese horario ya no está disponible. Elegí otro.", { reason: "SLOT_UNAVAILABLE" });
    }
  } else if (branch.scheduling.scheduledOnly) {
    throw conflict("Este comercio solo acepta pedidos programados. Elegí una franja.", { reason: "SCHEDULING_ONLY" });
  } else if (merchant.paused) {
    throw conflict("El comercio pausó los pedidos por un rato. Probá en unos minutos.", {
      reason: "MERCHANT_PAUSED",
      schedulingAvailable: branch.scheduling.enabled,
    });
  } else if (!branch.openNow) {
    throw conflict("El comercio está cerrado en este momento", {
      reason: "BRANCH_CLOSED",
      schedulingAvailable: branch.scheduling.enabled,
    });
  }

  const paymentMethod = input.paymentMethod ?? PaymentMethod.CASH;
  let transferDetails: TransferDetails | null = null;
  if (paymentMethod === PaymentMethod.MERCADO_PAGO && !merchant.payment.card) {
    throw conflict("Este comercio no acepta tarjeta", { reason: "PAYMENT_METHOD_NOT_AVAILABLE" });
  }
  const digital = paymentMethod === PaymentMethod.MERCADO_PAGO;
  if (paymentMethod === PaymentMethod.CASH && !merchant.payment.cash) {
    throw conflict("Este comercio no acepta efectivo", { reason: "PAYMENT_METHOD_NOT_AVAILABLE" });
  }
  if (paymentMethod === PaymentMethod.TRANSFER) {
    transferDetails = await getTransferDetails(db, merchant.id);
    if (!transferDetails) throw conflict("Este comercio no acepta transferencias", { reason: "PAYMENT_METHOD_NOT_AVAILABLE" });
  }

  let zone: (typeof branch.zones)[number] | undefined;
  if (input.fulfillmentType === FulfillmentType.PICKUP) {
    if (!branch.acceptsPickup) throw conflict("Esta sucursal no acepta retiro en el local", { reason: "PICKUP_NOT_AVAILABLE" });
  } else {
    if (!branch.acceptsDelivery) throw conflict("Esta sucursal no hace envíos", { reason: "DELIVERY_NOT_AVAILABLE" });
    zone = branch.zones.find((z) => z.id === input.deliveryZoneId);
    if (!zone) throw badRequest("Elegí una zona de envío de la sucursal", { field: "deliveryZoneId" });
    if (!input.deliveryAddress?.line.trim()) throw badRequest("Falta la dirección de entrega", { field: "deliveryAddress" });
    const pin = input.deliveryAddress.location;
    if (pin && branch.lat !== null && branch.lng !== null && distanceMeters(pin, { lat: branch.lat, lng: branch.lng }) > MAX_DROPOFF_DISTANCE_M) {
      throw badRequest("El punto marcado en el mapa queda demasiado lejos del comercio", { field: "deliveryAddress.location" });
    }
    // Zonas con radio (ADR 0037): la elegida tiene que llegar hasta el punto de entrega.
    const branchPoint = branch.lat !== null && branch.lng !== null ? { lat: branch.lat, lng: branch.lng } : null;
    const reach = zonesForDropoff(branch.zones, branchPoint, pin ?? null);
    if (reach.needsLocation) {
      throw conflict("Marcá tu dirección en el mapa para calcular el envío", { reason: "LOCATION_REQUIRED" });
    }
    if (!reach.covering.some((z) => z.id === zone!.id)) {
      throw conflict("Tu dirección queda fuera de esa zona de envío", {
        reason: reach.covering.length > 0 ? "WRONG_ZONE" : "OUT_OF_ZONE",
        zoneIds: reach.covering.map((z) => z.id),
      });
    }
  }

  const lines = await priceLines(db, merchant.id, input.items);
  if (lines.some((l) => l.ageRestricted) && input.ageConfirmed !== true) {
    throw conflict("Este pedido tiene productos para mayores de 18: confirmá tu edad", { reason: "AGE_CONFIRMATION_REQUIRED" });
  }

  const subtotalMinor = lines.reduce((sum, l) => sum + l.totalMinor, 0);
  // Con recargo por lluvia o demanda (ADR 0053), el envío de la zona ya viene subido.
  const deliveryFeeMinor = zone?.feeMinor ?? 0;
  const deliverySurchargeMinor = zone ? zone.feeMinor - zone.baseFeeMinor : 0;
  if (zone && subtotalMinor < zone.minOrderMinor) {
    throw conflict("No llegás al pedido mínimo de la zona", {
      reason: "MIN_ORDER_NOT_MET",
      minOrderMinor: zone.minOrderMinor,
      subtotalMinor,
    });
  }

  // Promo del comercio (ADR 0030): la mejor oferta o el cupón. Un cupón inválido corta acá. Si el
  // código es de Voyya, el comercio aplica solo su oferta y el cupón va a la promo de Voyya.
  const platformCode = await isPlatformCouponCode(db, input.couponCode);
  const { applied: promo } = await resolveOrderPromotion(db, {
    merchantId: merchant.id,
    customerUserId: opts.customerUserId ?? null,
    customerPhone: input.customer.phone,
    lines: lines.map((l) => ({ productId: l.productId, totalMinor: l.totalMinor, quantity: l.quantity })),
    deliveryFeeMinor,
    couponCode: platformCode ? null : input.couponCode,
    now,
  });
  const discountMinor = promo?.discountMinor ?? 0;
  // Envío gratis del comercio: cubre el envío, no los productos (no toca la comisión ni la base de
  // la promo de Voyya, y Voyya no regala un envío que ya regaló el comercio).
  const merchantSplit = splitMerchantDiscount(promo?.discountType, discountMinor);
  // Promo de Voyya (ADR 0047), encima de la del comercio.
  const platformPromo = await resolvePlatformPromotion(db, {
    merchantId: merchant.id,
    cityId: branch.cityId,
    customerUserId: opts.customerUserId ?? null,
    customerPhone: input.customer.phone,
    firstOrder: await isFirstOrder(db, opts.customerUserId ?? null, input.customer.phone),
    subtotalMinor,
    merchantDiscountMinor: merchantSplit.productsMinor,
    deliveryFeeMinor: deliveryFeeMinor - merchantSplit.deliveryMinor,
    couponCode: platformCode ? input.couponCode : null,
    now,
  });
  const platformDiscountMinor = platformPromo?.discountMinor ?? 0;
  // Tarifa de servicio (ADR 0049): la paga el cliente y es de Voyya. No entra en la comisión.
  const serviceFeeMinor = await currentServiceFee(db, now);
  const totalMinor = subtotalMinor - discountMinor - platformDiscountMinor + deliveryFeeMinor + serviceFeeMinor;
  if (paymentMethod === PaymentMethod.CASH && input.cashPaysWithMinor != null && input.cashPaysWithMinor < totalMinor) {
    throw badRequest("Con ese monto no llegás al total del pedido", { field: "cashPaysWithMinor", totalMinor });
  }

  try {
    const orderId = await db.transaction(async (tx) => {
      if (!digital && serviceFeeMinor > 0) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`offline-order:${merchant.id}`}))`);
        const replay = await findByIdempotencyKey(tx, idempotencyKey, opts.customerUserId ?? null);
        if (replay) return { id: replay.id, replayed: true };
        await assertOfflineOrderCredit(tx, merchant.id, serviceFeeMinor);
      }
      if (scheduledFor && branch.scheduling.slotCapacity !== null) {
        // Un lock por franja: dos pedidos simultáneos no pueden pasarse del cupo.
        const lockKey = `slot:${branch.id}:${scheduledFor.toISOString()}`;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
        const [taken] = await tx
          .select({ n: count() })
          .from(orders)
          .where(and(eq(orders.branchId, branch.id), eq(orders.scheduledFor, scheduledFor), notInArray(orders.status, RELEASES_SLOT)));
        if ((taken?.n ?? 0) >= branch.scheduling.slotCapacity) {
          throw conflict("Ese horario se llenó. Elegí otro.", { reason: "SLOT_FULL" });
        }
      }
      const [row] = await tx
        .insert(orders)
        .values({
          code: orderCode(),
          merchantId: merchant.id,
          branchId: branch.id,
          merchantName: merchant.displayName,
          merchantSlug: merchant.slug,
          branchName: branch.name,
          branchAddress: branch.addressLine,
          // Efectivo/transferencia: va directo al comercio. Tarjeta: espera la confirmación del pago
          // (SPEC §7.1 paso 6); el comercio no lo ve hasta que se aprueba.
          status: digital ? OrderStatus.PENDING_PAYMENT : OrderStatus.PLACED,
          fulfillmentType: input.fulfillmentType,
          paymentMethod,
          paymentStatus: PaymentStatus.PENDING,
          transferDetails,
          scheduledFor,
          customerName: input.customer.name,
          customerPhone: input.customer.phone,
          recipient: input.fulfillmentType === FulfillmentType.DELIVERY && input.recipient
            ? { name: input.recipient.name.trim(), phone: input.recipient.phone.trim() } : null,
          customerUserId: opts.customerUserId ?? null,
          deliveryZoneId: zone?.id ?? null,
          deliveryZoneName: zone?.name ?? null,
          deliveryAddressLine: zone ? input.deliveryAddress!.line.trim() : null,
          deliveryAddressNotes: zone ? input.deliveryAddress?.notes?.trim() || null : null,
          deliveryLat: zone ? (input.deliveryAddress?.location?.lat ?? null) : null,
          deliveryLng: zone ? (input.deliveryAddress?.location?.lng ?? null) : null,
          notes: input.notes?.trim() || null,
          cashPaysWithMinor: paymentMethod === PaymentMethod.CASH ? (input.cashPaysWithMinor ?? null) : null,
          ageConfirmed: input.ageConfirmed === true,
          subtotalMinor,
          discountMinor,
          promotionId: promo?.promotionId ?? null,
          promotionLabel: promo?.label ?? null,
          promotionTitle: promo?.title ?? null,
          couponCode: promo?.code ?? null,
          platformDiscountMinor,
          platformPromotionId: platformPromo?.promotionId ?? null,
          platformPromotionLabel: platformPromo?.label ?? null,
          platformPromotionTitle: platformPromo?.title ?? null,
          platformCouponCode: platformPromo?.code ?? null,
          deliveryFeeMinor,
          deliverySurchargeMinor,
          serviceFeeMinor,
          totalMinor,
          sourceKind: source?.kind ?? null,
          sourceId: source?.id ?? null,
          idempotencyKey,
          // Con tarjeta el plazo para aceptar corre desde que se aprueba el pago.
          acceptDeadlineAt: digital ? null : acceptDeadline(now, opts.acceptTimeoutMs ?? DEFAULT_ACCEPT_TIMEOUT_MS, scheduledFor),
          // Con tarjeta se estima cuando se aprueba el pago (pasa a PLACED).
          ...(!digital &&
            etaColumns(
              { fulfillmentType: input.fulfillmentType, scheduledFor, etaPromisedTo: null },
              "KITCHEN",
              merchant.prepMinutes,
              now,
            )),
        })
        .returning({ id: orders.id, code: orders.code });
      const id = row!.id;
      // Uso de la promo: cupo atómico, en la misma transacción (si se agotó, no se crea el pedido).
      if (promo) await redeemPromotion(tx, promo, id, opts.customerUserId ?? null, input.customer.phone);
      if (platformPromo) await redeemPlatformPromotion(tx, platformPromo, id, opts.customerUserId ?? null, input.customer.phone);

      const items = lines.map(({ options, ageRestricted: _ageRestricted, ...rest }, i) => ({ options, row: { id: randomUUID(), orderId: id, ...rest, sortOrder: i } }));
      await tx.insert(orderItems).values(items.map((i) => i.row));
      const itemOptions = items.flatMap((i) => i.options.map((o) => ({ orderItemId: i.row.id, ...o })));
      if (itemOptions.length) await tx.insert(orderItemOptions).values(itemOptions);
      await tx.insert(orderEvents).values({
        orderId: id,
        fromStatus: null,
        toStatus: digital ? OrderStatus.PENDING_PAYMENT : OrderStatus.PLACED,
        actorType: "CUSTOMER",
        actorUserId: opts.customerUserId ?? null,
      });
      if (digital) return { id, replayed: false };
      const [created] = await tx.select().from(orders).where(eq(orders.id, id));
      await trackOrderStatus(tx, created!, null, OrderStatus.PLACED, "CUSTOMER", now);
      // Aviso push al comercio: misma transacción, se envía después (outbox, ADR 0009).
      await enqueueOrderPlaced(tx, {
        id,
        code: row!.code,
        merchantId: merchant.id,
        merchantName: merchant.displayName,
        customerName: input.customer.name,
        fulfillmentType: input.fulfillmentType,
        totalMinor,
        scheduledFor,
        timezone: branch.timezone,
      });
      return { id, replayed: false };
    });
    return { order: await loadOrder(db, orderId.id), trackingToken: trackingToken(opts.secret, orderId.id), replayed: orderId.replayed };
  } catch (err) {
    // Dos requests simultáneos con la misma clave: gana uno y el otro devuelve ese pedido.
    if (isUniqueViolation(err)) {
      const winner = await findByIdempotencyKey(db, idempotencyKey, opts.customerUserId ?? null);
      if (winner) return { order: winner, trackingToken: trackingToken(opts.secret, winner.id), replayed: true };
    }
    throw err;
  }
}

/**
 * Precio y validación de cada ítem con las reglas de dominio (lo comparten el pedido y la
 * cotización del checkout).
 */
async function priceLines(db: DbOrTx, merchantId: string, items: CreateOrderInput["items"]) {
  const products = await getProductsForOrder(db, merchantId, items.map((i) => i.productId));
  return items.map((item, index) => {
    const product = products.get(item.productId);
    if (!product) {
      throw conflict("Un producto ya no está disponible", { reason: "PRODUCT_UNAVAILABLE", itemIndex: index });
    }
    const result = priceSelection(product as PricedProduct, { variantId: item.variantId, modifiers: item.modifiers });
    if (!result.ok) {
      throw conflict(`«${product.name}»: la selección no es válida`, {
        reason: "ITEM_INVALID",
        itemIndex: index,
        errors: result.errors,
      });
    }
    const variant = product.variants.find((v) => v.id === result.variantId);
    const options = item.modifiers.map((pick) => {
      const group = product.modifierGroups.find((g) => g.modifiers.some((m) => m.id === pick.modifierId))!;
      const modifier = group.modifiers.find((m) => m.id === pick.modifierId)!;
      return { modifierId: modifier.id, groupName: group.name, name: modifier.name, quantity: pick.quantity, priceDeltaMinor: modifier.priceDeltaMinor };
    });
    return {
      productId: product.id,
      productName: product.name,
      variantId: variant?.id ?? null,
      variantName: variant?.name ?? null,
      unitPriceMinor: result.unitPriceMinor,
      quantity: item.quantity,
      totalMinor: result.unitPriceMinor * item.quantity,
      notes: item.notes?.trim() || null,
      comboItems: product.comboItems.length ? product.comboItems.map((c) => ({ name: c.name, quantity: c.quantity })) : null,
      options,
      ageRestricted: product.ageRestricted,
    };
  });
}

export interface OrderQuote {
  subtotalMinor: number;
  discountMinor: number;
  platformDiscountMinor: number;
  deliveryFeeMinor: number;
  /** Tarifa de servicio (ADR 0049); 0 mientras no se cobra. */
  serviceFeeMinor: number;
  totalMinor: number;
  /** `freeDelivery`: el descuento es el envío (el cliente lo ve tachado). */
  promotion: { title: string; label: string; code: string | null; freeDelivery: boolean } | null;
  /** Promo de Voyya (ADR 0047), encima de la del comercio. */
  platformPromotion: { title: string; label: string; code: string | null } | null;
  /** Ingresó un cupón válido, pero la oferta vigente descuenta más: se aplica la oferta. */
  couponOutdone: boolean;
  /** El cupón no se puede usar (inválido, vencido, agotado, ya usado, mínimo…). */
  couponError: { reason: string; message: string } | null;
}

/**
 * Cotización del checkout (ADR 0030): subtotal, descuento, envío y total con las mismas reglas que
 * el pedido, sin crearlo. Un cupón que no sirve no corta la cotización: vuelve en `couponError`.
 */
export async function quoteOrder(db: Db, input: Omit<CreateOrderInput, "customer">, customerUserId: string, now = new Date()): Promise<OrderQuote> {
  const merchant = await findApprovedMerchantBySlug(db, input.merchantSlug, now);
  if (!merchant) throw notFound("Comercio");
  const branch = merchant.branches.find((b) => b.id === input.branchId);
  if (!branch) throw badRequest("Sucursal inválida", { field: "branchId" });
  if (branch.scheduling.scheduledOnly && !input.scheduledFor) {
    throw conflict("Este comercio solo acepta pedidos programados. Elegí una franja.", { reason: "SCHEDULING_ONLY" });
  }
  const zone = input.fulfillmentType === FulfillmentType.DELIVERY ? branch.zones.find((z) => z.id === input.deliveryZoneId) : undefined;
  const lines = await priceLines(db, merchant.id, input.items);
  const subtotalMinor = lines.reduce((sum, l) => sum + l.totalMinor, 0);
  const deliveryFeeMinor = zone?.feeMinor ?? 0;
  const [profile] = await db.select({ phone: customerProfiles.phone }).from(customerProfiles).where(eq(customerProfiles.userId, customerUserId));
  const customerPhone = profile?.phone ?? null;
  const req = {
    merchantId: merchant.id,
    customerUserId,
    customerPhone,
    lines: lines.map((l) => ({ productId: l.productId, totalMinor: l.totalMinor, quantity: l.quantity })),
    deliveryFeeMinor,
    now,
  };
  let couponError: OrderQuote["couponError"] = null;
  const asCouponError = (err: unknown) => {
    const reason = err instanceof AppError ? (err.details as { reason?: string } | undefined)?.reason : undefined;
    if (!reason?.startsWith("COUPON_")) throw err;
    couponError = { reason, message: (err as Error).message };
  };
  const platformCode = await isPlatformCouponCode(db, input.couponCode);
  let resolved;
  try {
    resolved = await resolveOrderPromotion(db, { ...req, couponCode: platformCode ? null : input.couponCode });
  } catch (err) {
    asCouponError(err);
    resolved = await resolveOrderPromotion(db, req);
  }
  const promo = resolved.applied;
  const discountMinor = promo?.discountMinor ?? 0;
  const merchantSplit = splitMerchantDiscount(promo?.discountType, discountMinor);
  const platformReq = {
    merchantId: merchant.id,
    cityId: branch.cityId,
    customerUserId,
    customerPhone,
    firstOrder: await isFirstOrder(db, customerUserId, customerPhone),
    subtotalMinor,
    merchantDiscountMinor: merchantSplit.productsMinor,
    deliveryFeeMinor: deliveryFeeMinor - merchantSplit.deliveryMinor,
    now,
  };
  let platformPromo: OrderPlatformPromotion | null;
  try {
    platformPromo = await resolvePlatformPromotion(db, { ...platformReq, couponCode: platformCode ? input.couponCode : null });
  } catch (err) {
    asCouponError(err);
    platformPromo = await resolvePlatformPromotion(db, platformReq);
  }
  const platformDiscountMinor = platformPromo?.discountMinor ?? 0;
  const serviceFeeMinor = await currentServiceFee(db, now);
  return {
    subtotalMinor,
    discountMinor,
    platformDiscountMinor,
    deliveryFeeMinor,
    serviceFeeMinor,
    totalMinor: subtotalMinor - discountMinor - platformDiscountMinor + deliveryFeeMinor + serviceFeeMinor,
    promotion: promo ? { title: promo.title, label: promo.label, code: promo.code, freeDelivery: merchantSplit.deliveryMinor > 0 } : null,
    platformPromotion: platformPromo ? { title: platformPromo.title, label: platformPromo.label, code: platformPromo.code } : null,
    couponOutdone: resolved.couponOutdone,
    couponError,
  };
}

/**
 * Para la promo de bienvenida (ADR 0047): el cliente no tiene ningún pedido que haya seguido
 * (los rechazados, cancelados o vencidos no cuentan). Sin usuario no hay bienvenida.
 */
/**
 * Para la bienvenida: ni la cuenta ni el teléfono tienen pedidos que hayan seguido. Con un mail
 * nuevo y el mismo número, la bienvenida no se repite (ADR 0077).
 */
async function isFirstOrder(db: DbOrTx, customerUserId: string | null, customerPhone?: string | null): Promise<boolean> {
  if (!customerUserId) return false;
  const key = phoneKey(customerPhone);
  const [row] = await db
    .select({ n: count() })
    .from(orders)
    .where(
      and(
        or(eq(orders.customerUserId, customerUserId), key ? samePhone(orders.customerPhone, key) : undefined),
        notInArray(orders.status, [OrderStatus.REJECTED, OrderStatus.CANCELLED, OrderStatus.EXPIRED]),
      ),
    );
  return (row?.n ?? 0) === 0;
}

/** Estados en curso. Se listan (en vez de excluir los finales) para que la consulta use los índices por estado. */
export const ACTIVE_ORDER_STATUSES = Object.values(OrderStatus).filter((s) => !isOrderFinal(s));

/** Solo los dígitos: "3491 555-123" y "3491555123" son el mismo teléfono. */
const phoneDigits = (phone: string) => phone.replace(/\D/g, "");

/**
 * Anti-abuso por teléfono (ADR 0010), contado en la base para que valga con varias instancias y
 * aunque cambie la IP: pedidos en curso en este comercio y pedidos de las últimas 24 h.
 */
async function assertPhoneLimits(
  db: Db,
  merchantId: string,
  phone: string,
  limits: Pick<OrderLimits, "maxActivePerPhone" | "maxDailyPerPhone">,
  now: Date,
) {
  const digits = phoneDigits(phone);
  // El final del número usa el índice; la segunda condición exige el número completo.
  const sameNumber = and(samePhone(orders.customerPhone, digits.slice(-10)), sql`regexp_replace(${orders.customerPhone}, '[^0-9]', '', 'g') = ${digits}`);

  if (limits.maxActivePerPhone > 0) {
    const [row] = await db
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.merchantId, merchantId), inArray(orders.status, ACTIVE_ORDER_STATUSES), sameNumber));
    if ((row?.n ?? 0) >= limits.maxActivePerPhone) {
      throw tooManyRequests("Ya tenés varios pedidos en curso en este comercio. Esperá a que avancen antes de hacer otro.", {
        reason: "TOO_MANY_ACTIVE_ORDERS",
        limit: limits.maxActivePerPhone,
      });
    }
  }
  if (limits.maxDailyPerPhone > 0) {
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const [row] = await db
      .select({ n: count() })
      .from(orders)
      .where(and(gte(orders.createdAt, since), sameNumber));
    if ((row?.n ?? 0) >= limits.maxDailyPerPhone) {
      throw tooManyRequests("Llegaste al máximo de pedidos por día con este teléfono. Probá mañana o comunicate con el comercio.", {
        reason: "DAILY_LIMIT",
        limit: limits.maxDailyPerPhone,
      });
    }
  }
}

/**
 * Reintento con la misma clave: devuelve el pedido ya creado, solo a quien lo creó. Con la clave de
 * otro cliente no se revela nada (ni el pedido ni su token de seguimiento).
 */
async function findByIdempotencyKey(db: DbOrTx, key: string, customerUserId: string | null): Promise<OrderDto | null> {
  const [row] = await db.select().from(orders).where(eq(orders.idempotencyKey, key));
  if (!row) return null;
  if (row.customerUserId !== customerUserId) {
    throw conflict("Esa clave de idempotencia ya se usó. Generá una nueva.", { reason: "IDEMPOTENCY_KEY_REUSED" });
  }
  const [dto] = await loadOrders(db, [row]);
  return dto ?? null;
}

// ---------------------------------------------------------------------------
// Cliente (con token de seguimiento)
// ---------------------------------------------------------------------------

/** Lo que necesita un reclamo de su pedido (ADR 0019). */
export interface OrderClaimSummary {
  id: string;
  code: string;
  merchantId: string;
  /** Cuenta del cliente (null en pedidos viejos de invitado). */
  customerUserId: string | null;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  subtotalMinor: number;
  totalMinor: number;
  /** Tarifa de servicio de Voyya (ADR 0049): con tarjeta va en el split. */
  serviceFeeMinor: number;
  /** Cuándo llegó a su estado final (null si sigue en curso). */
  finishedAt: Date | null;
  commission: {
    pricingVersionId: string;
    plan: string;
    category: string;
    basisMinor: number;
    amountMinor: number;
  } | null;
}

async function claimSummary(db: DbOrTx, row: OrderRow): Promise<OrderClaimSummary> {
  const [last] = isOrderFinal(row.status)
    ? await db
        .select({ at: orderEvents.createdAt })
        .from(orderEvents)
        .where(and(eq(orderEvents.orderId, row.id), eq(orderEvents.toStatus, row.status)))
        .orderBy(desc(orderEvents.createdAt))
        .limit(1)
    : [];
  return {
    id: row.id,
    code: row.code,
    merchantId: row.merchantId,
    customerUserId: row.customerUserId,
    status: row.status,
    paymentMethod: row.paymentMethod,
    subtotalMinor: row.subtotalMinor,
    totalMinor: row.totalMinor,
    serviceFeeMinor: row.serviceFeeMinor,
    finishedAt: last?.at ?? null,
    commission:
      row.pricingVersionId && row.commissionPlan && row.commissionCategory && row.commissionBasisMinor !== null && row.commissionMinor !== null
        ? {
            pricingVersionId: row.pricingVersionId,
            plan: row.commissionPlan,
            category: row.commissionCategory,
            basisMinor: row.commissionBasisMinor,
            amountMinor: row.commissionMinor,
          }
        : null,
  };
}

/** Resumen para reclamos, verificando el token de seguimiento del cliente. */
export async function getOrderClaimSummaryForCustomer(db: DbOrTx, orderId: string, token: string | undefined, secret: string) {
  assertTrackingToken(secret, orderId, token);
  const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!row) throw notFound("Pedido");
  return claimSummary(db, row);
}

/** Pedidos completados (entregados o retirados) por comercio desde `since` (para métricas de reclamos). */
export async function countCompletedOrders(db: DbOrTx, since: Date, merchantId?: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ merchantId: orders.merchantId, n: count() })
    .from(orders)
    .where(
      and(
        inArray(orders.status, [OrderStatus.DELIVERED, OrderStatus.PICKED_UP]),
        gte(orders.createdAt, since),
        merchantId ? eq(orders.merchantId, merchantId) : undefined,
      ),
    )
    .groupBy(orders.merchantId);
  return new Map(rows.map((r) => [r.merchantId, r.n]));
}

/** Resumen para reclamos, del lado del comercio o del admin (sin token). */
export async function getOrderClaimSummary(db: DbOrTx, orderId: string) {
  const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!row) throw notFound("Pedido");
  return claimSummary(db, row);
}

/** Total de cada pedido, para listados de reclamos. */
export async function orderTotals(db: DbOrTx, orderIds: string[]): Promise<Map<string, number>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db.select({ id: orders.id, totalMinor: orders.totalMinor }).from(orders).where(inArray(orders.id, orderIds));
  return new Map(rows.map((r) => [r.id, r.totalMinor]));
}

/** El cliente registra su celular para recibir avisos del pedido (Expo Push, ADR 0020). */
export async function registerOrderPushToken(db: Db, orderId: string, token: string | undefined, secret: string, expoToken: string) {
  assertTrackingToken(secret, orderId, token);
  await saveCustomerPushToken(db, orderId, expoToken);
}

export interface CustomerOrderSummary {
  id: string;
  code: string;
  merchantName: string;
  /** Para abrir su menú desde «Volver a pedir» (ADR 0028). */
  merchantSlug: string;
  /** «2× Muzzarella, Coca 1,5 L»: lo que se pidió, para reconocerlo. */
  itemsSummary: string;
  status: OrderStatus;
  /** Cómo terminó si no llegó a destino: quién lo canceló, si no respondieron, etc. */
  outcome: OrderOutcome | null;
  /** Lo que escribió el comercio al rechazarlo o cancelarlo. */
  outcomeReason: string | null;
  fulfillmentType: FulfillmentType;
  totalMinor: number;
  createdAt: string;
  /** Para abrir el seguimiento desde cualquier celular con la misma cuenta. */
  trackingToken: string;
}

/** Pedidos hechos con la cuenta del cliente (ADR 0026), los más nuevos primero. */
export async function listCustomerOrders(db: Db, userId: string, secret: string, limit = 50): Promise<CustomerOrderSummary[]> {
  const rows = await db
    .select({
      id: orders.id,
      code: orders.code,
      merchantName: orders.merchantName,
      merchantSlug: orders.merchantSlug,
      status: orders.status,
      statusReason: orders.statusReason,
      fulfillmentType: orders.fulfillmentType,
      totalMinor: orders.totalMinor,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(eq(orders.customerUserId, userId))
    .orderBy(desc(orders.createdAt))
    .limit(limit);
  const failed = rows.filter((r) => orderOutcome(r.status, undefined) !== null);
  const [items, closings] = await Promise.all([
    rows.length
      ? db
          .select({ orderId: orderItems.orderId, productName: orderItems.productName, quantity: orderItems.quantity })
          .from(orderItems)
          .where(inArray(orderItems.orderId, rows.map((r) => r.id)))
          .orderBy(asc(orderItems.sortOrder))
      : [],
    failed.length
      ? db
          .select({ orderId: orderEvents.orderId, toStatus: orderEvents.toStatus, fromStatus: orderEvents.fromStatus, actorType: orderEvents.actorType })
          .from(orderEvents)
          .where(inArray(orderEvents.orderId, failed.map((r) => r.id)))
      : [],
  ]);
  const summary = (orderId: string) =>
    items
      .filter((i) => i.orderId === orderId)
      .map((i) => (i.quantity > 1 ? `${i.quantity}× ${i.productName}` : i.productName))
      .join(", ");
  return rows.map(({ statusReason, ...r }) => {
    const closing = closings.find((e) => e.orderId === r.id && e.toStatus === r.status);
    const outcome = orderOutcome(r.status, closing);
    return {
      ...r,
      outcome,
      outcomeReason: outcome && closing?.actorType === "MERCHANT" ? statusReason : null,
      itemsSummary: summary(r.id),
      createdAt: r.createdAt.toISOString(),
      trackingToken: trackingToken(secret, r.id),
    };
  });
}

export async function getOrderForCustomer(db: Db, orderId: string, token: string | undefined, secret: string) {
  assertTrackingToken(secret, orderId, token);
  const [order, tracking] = await Promise.all([loadOrder(db, orderId), getCustomerDeliveryInfo(db, orderId)]);
  // Dónde está el local, para el mapa del seguimiento (ADR 0057).
  const [branch] = await db.select({ lat: branches.lat, lng: branches.lng }).from(branches).where(eq(branches.id, order.branch.id));
  const branchLocation = branch?.lat != null && branch.lng != null ? { lat: branch.lat, lng: branch.lng } : null;
  return { ...order, branchLocation, tracking };
}

/**
 * El cliente sube el comprobante de la transferencia (opcional, ADR 0043). Uno por pedido: subir
 * otro lo reemplaza. Solo mientras el comercio no confirmó el cobro; vale también con el pedido
 * cancelado, porque el cliente pudo haber transferido igual y el comercio tiene que devolverlo.
 * No cambia el estado del pago: el comprobante no prueba nada, el comercio lo ve en su cuenta.
 */
export async function uploadTransferReceipt(db: Db, orderId: string, token: string | undefined, secret: string, bytes: Buffer) {
  assertTrackingToken(secret, orderId, token);
  const check = (row: OrderRow | undefined): OrderRow => {
    if (!row) throw notFound("Pedido");
    if (row.paymentMethod !== PaymentMethod.TRANSFER) {
      throw conflict("Este pedido no se paga por transferencia", { reason: "NOT_A_TRANSFER" });
    }
    if (row.paymentStatus !== PaymentStatus.PENDING) {
      throw conflict("El comercio ya confirmó tu transferencia", { reason: "PAYMENT_NOT_PENDING", paymentStatus: row.paymentStatus });
    }
    return row;
  };
  const found = check((await db.select().from(orders).where(eq(orders.id, orderId)))[0]);

  const image = await processImage(bytes, "receipt");
  // Tiene datos bancarios y el nombre del cliente: la ruta lleva bastante azar para no ser adivinable.
  const path = mediaPath(found.merchantId, `receipt-${randomBytes(16).toString("hex")}`);
  await media.put(path, image, "image/webp");
  let previous = null as string | null;
  try {
    await db.transaction(async (tx) => {
      const row = check((await tx.select().from(orders).where(eq(orders.id, orderId)).for("update"))[0]);
      previous = row.transferReceiptPath;
      await tx.update(orders).set({ transferReceiptPath: path, transferReceiptAt: new Date() }).where(eq(orders.id, orderId));
    });
  } catch (err) {
    await media.remove(path).catch(() => undefined);
    throw err;
  }
  if (previous) await media.remove(previous).catch(() => undefined);
  return getOrderForCustomer(db, orderId, token, secret);
}

export async function cancelOrderByCustomer(
  db: Db,
  orderId: string,
  token: string | undefined,
  secret: string,
  reason: string | null,
): Promise<void> {
  assertTrackingToken(secret, orderId, token);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!row) throw notFound("Pedido");
    if (!customerCanCancel(row.status)) {
      throw conflict("El comercio ya aceptó el pedido: para cancelarlo, comunicate con el comercio", {
        reason: "NOT_CANCELLABLE",
        status: row.status,
      });
    }
    await applyTransition(tx, row, OrderStatus.CANCELLED, { actorType: "CUSTOMER", actorUserId: null, reason: reason ?? "Cancelado por el cliente" });
  });
}

/**
 * Lo que ve el comercio del contacto del cliente (ADR 0077). El teléfono queda oculto, para que el
 * comercio y el cliente hablen por el chat y el pedido no se arregle por fuera. Solo se muestra el
 * teléfono de quien recibe mientras un pedido con envío está en curso y no lo tiene un repartidor
 * de Voyya: lo necesita el cadete propio del comercio. Con repartidor de Voyya, el teléfono le
 * llega a él en su app (ADR 0064).
 */
export type MerchantView<T extends OrderDto> = Omit<T, "customer" | "recipient"> & {
  customer: { name: string; phone: string | null };
  recipient: { name: string; phone: string | null } | null;
};

export function merchantContactView<T extends OrderDto>(o: T, dispatch: DeliveryDto | null): MerchantView<T> {
  // Con un reparto de Voyya pedido, el que llama al cliente es el repartidor, no el comercio.
  const ownCourier = o.fulfillmentType === FulfillmentType.DELIVERY && !isOrderFinal(o.status) && !dispatch;
  return {
    ...o,
    customer: { name: o.customer.name, phone: ownCourier && !o.recipient ? o.customer.phone : null },
    recipient: o.recipient ? { name: o.recipient.name, phone: ownCourier ? o.recipient.phone : null } : null,
  };
}

/** El pedido y su reparto como los ve el comercio: el reparto tampoco lleva el teléfono de quien recibe. */
function withMerchantDispatch<T extends OrderDto>(o: T, dispatch: DeliveryDto | null) {
  return {
    ...merchantContactView(o, dispatch),
    dispatch: dispatch && { ...dispatch, recipient: dispatch.recipient && { name: dispatch.recipient.name, phone: null } },
  };
}

/** El pedido como lo ve el comercio, con su reparto para decidir si se muestra el teléfono. */
async function merchantOrder(db: DbOrTx, o: OrderDto): Promise<MerchantView<OrderDto>> {
  return merchantContactView(o, (await getDeliveriesForOrders(db, [o.id])).get(o.id) ?? null);
}

// ---------------------------------------------------------------------------
// Comercio
// ---------------------------------------------------------------------------

/** `active`: pedidos en curso (más antiguos primero). `done`: últimos 50 finalizados. */
export async function listMerchantOrders(
  db: Db,
  merchantId: string,
  userId: string,
  scope: "active" | "done",
): Promise<Array<MerchantView<OrderDto> & { dispatch: DeliveryDto | null }>> {
  await getMerchantAccess(db, merchantId, userId);
  const finals = Object.values(OrderStatus).filter(isOrderFinal);
  // Pedidos con tarjeta nunca pagados (esperando el pago o vencidos sin pagar): el comercio no los ve.
  const seen = sql`not (${orders.paymentMethod} = ${PaymentMethod.MERCADO_PAGO} and ${orders.paymentConfirmedAt} is null)`;
  const rows =
    scope === "active"
      ? await db
          .select()
          .from(orders)
          .where(and(eq(orders.merchantId, merchantId), inArray(orders.status, ACTIVE_ORDER_STATUSES), seen))
          .orderBy(asc(orders.createdAt))
      : await db
          .select()
          .from(orders)
          .where(and(eq(orders.merchantId, merchantId), inArray(orders.status, finals), seen))
          .orderBy(desc(orders.updatedAt))
          .limit(50);
  const [list, byOrder] = await Promise.all([loadOrders(db, rows), getDeliveriesForOrders(db, rows.map((r) => r.id))]);
  return list.map((o) => {
    const dispatch = byOrder.get(o.id) ?? null;
    return withMerchantDispatch(o, dispatch);
  });
}

/**
 * Cambio de estado por el comercio. Solo las acciones de `merchantOrderActions` (domain);
 * las que lo piden requieren motivo. "Listo" en un retiro pasa además a "Listo para retirar".
 */
export async function transitionMerchantOrder(
  db: Db,
  merchantId: string,
  orderId: string,
  to: OrderStatus,
  reason: string | null,
  actorUserId: string,
): Promise<MerchantView<OrderDto>> {
  await getMerchantAccess(db, merchantId, actorUserId);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
      .for("update");
    if (!row) throw notFound("Pedido");

    const action = merchantOrderActions(row.status, row.fulfillmentType).find((a) => a.to === to);
    if (!action || !canTransitionOrder(row.status, to, row.fulfillmentType)) {
      throw conflict("Ese cambio de estado no es válido ahora", { reason: "INVALID_TRANSITION", status: row.status, to });
    }
    if (action.needsReason && !reason?.trim()) throw badRequest("Indicá el motivo (lo ve el cliente)", { field: "reason" });
    if (to === OrderStatus.CANCELLED) {
      // Control de fugas (ADR 0038): pasados unos minutos de aceptado, solo cancela Voyya.
      const [accepted] = await tx
        .select({ createdAt: orderEvents.createdAt })
        .from(orderEvents)
        .where(and(eq(orderEvents.orderId, row.id), eq(orderEvents.toStatus, OrderStatus.ACCEPTED)))
        .limit(1);
      if (accepted && Date.now() - accepted.createdAt.getTime() > MERCHANT_CANCEL_WINDOW_MINUTES * 60_000) {
        throw conflict(`Pasaron más de ${MERCHANT_CANCEL_WINDOW_MINUTES} minutos desde que lo aceptaste: para cancelarlo, escribinos`, {
          reason: "CANCEL_WINDOW_CLOSED",
        });
      }
    }
    if (BY_COURIER.includes(to)) {
      const delivery = (await getDeliveriesForOrders(tx, [row.id])).get(row.id);
      if (delivery) {
        throw conflict(
          delivery.courier
            ? "Este envío lo está haciendo un repartidor: el estado se actualiza desde su app"
            : "Hay una búsqueda de repartidor en curso: cancelala antes de mandarlo por tu cuenta",
          { reason: "DELIVERY_IN_PROGRESS" },
        );
      }
    }
    if (to === OrderStatus.CANCELLED || to === OrderStatus.REJECTED) await cancelDeliveriesForOrder(tx, row.id, reason?.trim() || null);

    // Aceptar o rechazar también cuenta como "visto": apaga la alarma.
    if (!row.acknowledgedAt) await tx.update(orders).set({ acknowledgedAt: new Date() }).where(eq(orders.id, row.id));

    const updated = await applyTransition(tx, row, to, { actorType: "MERCHANT", actorUserId, reason: reason?.trim() || null });
    if (to === OrderStatus.ACCEPTED) {
      if (row.scheduledFor) {
        await enqueueScheduledReminder(tx, row, row.scheduledFor);
      } else {
        // Lo antes posible: aceptar es mandarlo a la cocina. El cliente igual ve los dos pasos.
        await applyTransition(tx, updated, OrderStatus.PREPARING, { actorType: "SYSTEM", actorUserId: null, reason: null }, 1);
      }
    }
    // El recordatorio del programado solo tiene sentido mientras siga sin empezarse.
    if (row.status === OrderStatus.ACCEPTED) await skipPendingNotifications(tx, `scheduled-${row.id}`, `Pasó a ${to}`);
    if (to === OrderStatus.READY) await markPickupReady(tx, row.id);
    if (to === OrderStatus.READY && row.fulfillmentType === FulfillmentType.PICKUP) {
      await applyTransition(tx, updated, OrderStatus.READY_FOR_PICKUP, { actorType: "SYSTEM", actorUserId: null, reason: null }, 1);
    }
    // Quién reparte (ADR 0101): marcar listo un envío pide repartidor solo, si no hay uno ya.
    if (to === OrderStatus.READY && row.fulfillmentType === FulfillmentType.DELIVERY && row.deliveryAddressLine) {
      const [merchant] = await tx.select({ couriers: merchants.deliveryCouriers }).from(merchants).where(eq(merchants.id, merchantId));
      const [teammate] = await tx
        .select({ id: merchantCouriers.courierId })
        .from(merchantCouriers)
        .where(eq(merchantCouriers.merchantId, merchantId))
        .limit(1);
      const offer = autoCourierOffer(merchant?.couriers ?? null, teammate !== undefined);
      const existing = (await getDeliveriesForOrders(tx, [row.id])).get(row.id);
      if (offer && !existing) await offerToCouriers(tx, updated, offer, actorUserId);
    }
  });
  return merchantOrder(db, await loadOrder(db, orderId));
}

/** Cuánto antes del horario de un programado se le recuerda al comercio que lo empiece. */
export const SCHEDULED_REMINDER_MINUTES = 60;

/** Aviso push al comercio una hora antes del horario de un pedido programado (o ya, si falta menos). */
async function enqueueScheduledReminder(tx: Tx, row: OrderRow, scheduledFor: Date): Promise<void> {
  const { timezone } = await getBranchSummary(tx, row.branchId);
  const at = new Intl.DateTimeFormat("es-AR", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(scheduledFor);
  await enqueueNotification(tx, {
    kind: "SCHEDULED_REMINDER",
    audience: "MERCHANT",
    merchantId: row.merchantId,
    orderId: row.id,
    payload: {
      title: `Programado para las ${at} · ${row.code}`,
      body: `${row.customerName} · ${row.fulfillmentType === FulfillmentType.PICKUP ? "Retira" : "Envío"}. Empezá a prepararlo.`,
      url: `/m/${row.merchantId}/orders`,
      tag: `scheduled-${row.id}`,
      expiresAt: scheduledFor.toISOString(),
    },
    sendAt: new Date(Math.max(Date.now(), scheduledFor.getTime() - SCHEDULED_REMINDER_MINUTES * 60_000)),
  });
}

async function applyTransition(
  tx: Tx,
  row: OrderRow,
  to: OrderStatus,
  actor: { actorType: OrderActorType; actorUserId: string | null; reason: string | null },
  offsetMs = 0,
): Promise<OrderRow> {
  const at = new Date(Date.now() + offsetMs);
  // Efectivo sin cobrar en un pedido que no sigue: ya no se espera ese pago. La transferencia queda
  // pendiente: puede haber llegado igual y el comercio tiene que poder registrarla (para devolverla).
  // Pago con tarjeta aprobado en un pedido que no sigue: hay que devolverlo (SPEC §8.2.2).
  const refundDigital =
    RELEASES_SLOT.includes(to) && row.paymentMethod === PaymentMethod.MERCADO_PAGO && row.paymentStatus === PaymentStatus.APPROVED;
  const dropCash =
    RELEASES_SLOT.includes(to) && row.paymentMethod === PaymentMethod.CASH && row.paymentStatus === PaymentStatus.PENDING;
  const stage = ETA_STAGE[to];
  // El tiempo de preparación cuenta desde que se acepta; listo y en camino solo miran el viaje.
  const eta = stage ? etaColumns(row, stage, stage === "KITCHEN" ? await prepMinutesNow(tx, row.merchantId, at) : null, at) : null;
  const [updated] = await tx
    .update(orders)
    .set({
      status: to,
      ...eta,
      ...(actor.reason !== null && { statusReason: actor.reason }),
      ...(dropCash && { paymentStatus: PaymentStatus.CANCELLED }),
      ...(refundDigital && { paymentStatus: PaymentStatus.REFUND_PENDING }),
      // Pedido con tarjeta que nunca se pagó: el pago ya no se espera.
      ...(RELEASES_SLOT.includes(to) && row.paymentMethod === PaymentMethod.MERCADO_PAGO && row.paymentStatus === PaymentStatus.PENDING && {
        paymentStatus: PaymentStatus.CANCELLED,
      }),
    })
    .where(eq(orders.id, row.id))
    .returning();
  // En vivo (ADR 0059): el tablero del comercio y el seguimiento del cliente.
  await publishLive(
    tx,
    { topic: `merchant:${row.merchantId}`, event: { type: "orders", orderId: row.id } },
    { topic: `order:${row.id}`, event: { type: "order", orderId: row.id } },
  );
  await tx.insert(orderEvents).values({
    orderId: row.id,
    fromStatus: row.status,
    toStatus: to,
    actorType: actor.actorType,
    actorUserId: actor.actorUserId,
    reason: actor.reason,
    createdAt: at,
  });
  // Analítica (ADR 0062): llegó al comercio, se entregó o se cayó.
  await trackOrderStatus(tx, updated!, row.status, to, actor.actorType, at, actor.actorUserId);
  // Venta concluida: se devenga la comisión en el ledger (SPEC §6.3), en la misma transacción.
  // Con tarjeta la comisión ya la retuvo el split (application_fee): no es deuda del comercio.
  // Lo mismo con la tarifa de servicio (ADR 0049): en efectivo o transferencia la cobró el comercio.
  if ((to === OrderStatus.PICKED_UP || to === OrderStatus.DELIVERED) && row.paymentMethod !== PaymentMethod.MERCADO_PAGO) {
    await accrueOrderCommission(tx, updated!);
    if (updated!.paymentStatus === PaymentStatus.APPROVED) await accrueServiceFee(tx, updated!);
  }
  // El pedido no siguió: el uso de la promo vuelve al cupo (ADR 0030).
  if (RELEASES_SLOT.includes(to) && row.promotionId) await reverseOrderPromotion(tx, row.id);
  if (RELEASES_SLOT.includes(to) && row.platformPromotionId) await reversePlatformPromotion(tx, row.id);
  // Promo de Voyya (ADR 0047): el descuento se le acredita al comercio, pague como pague el cliente.
  if (to === OrderStatus.PICKED_UP || to === OrderStatus.DELIVERED) await creditPlatformPromotion(tx, updated!);
  if (refundDigital) {
    for (const listener of paidCancelListeners) await listener(tx, { orderId: row.id, reason: actor.reason ?? `Pedido ${to.toLowerCase()}` });
  }
  await enqueueStatusEmail(tx, row, to, actor, refundDigital);
  await enqueueStatusPush(tx, row, to, actor, refundDigital);
  // Control de fugas (ADR 0038): un rato después, se le pregunta al cliente si se lo entregaron igual.
  if (actor.actorType === "MERCHANT" && (to === OrderStatus.REJECTED || to === OrderStatus.CANCELLED) && row.status !== OrderStatus.PENDING_PAYMENT) {
    await enqueueNotification(tx, {
      kind: "LEAK_CHECK",
      audience: "CUSTOMER",
      merchantId: row.merchantId,
      orderId: row.id,
      payload: {
        title: "¿Te llegó tu pedido igual?",
        body: `${row.merchantName} canceló el pedido ${row.code}. Contanos si te lo entregaron de todas formas.`,
        url: `/order/${row.id}`,
        tag: `leak-check-${row.id}`,
      },
      sendAt: new Date(at.getTime() + LEAK_CHECK.delayMinutes * 60 * 1000),
    });
  }
  return updated!;
}

/**
 * Email al cliente cuando el pedido se acepta o no sigue (ADR 0032). No cuando lo cancela él mismo,
 * ni para un pago con tarjeta que nunca se completó (el pedido no llegó al comercio).
 */
async function enqueueStatusEmail(
  tx: Tx,
  row: OrderRow,
  to: OrderStatus,
  actor: { actorType: OrderActorType; reason: string | null },
  refund: boolean,
): Promise<void> {
  if (!row.customerUserId || row.status === OrderStatus.PENDING_PAYMENT) return;
  const kind: OrderEmailKind | null =
    to === OrderStatus.ACCEPTED
      ? "ORDER_ACCEPTED"
      : to === OrderStatus.REJECTED
        ? "ORDER_REJECTED"
        : to === OrderStatus.EXPIRED
          ? "ORDER_EXPIRED"
          : to === OrderStatus.CANCELLED && actor.actorType !== "CUSTOMER"
            ? "ORDER_CANCELLED"
            : null;
  if (!kind) return;
  const [names, items] = await Promise.all([
    getMerchantNames(tx, [row.merchantId]),
    tx.select({ name: orderItems.productName, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, row.id)),
  ]);
  await enqueueOrderEmail(tx, {
    kind,
    userId: row.customerUserId,
    orderId: row.id,
    data: {
      code: row.code,
      merchantName: names.get(row.merchantId) ?? "El comercio",
      customerName: row.customerName,
      fulfillmentType: row.fulfillmentType,
      totalMinor: row.totalMinor,
      items,
      reason: kind === "ORDER_EXPIRED" ? null : actor.reason,
      refund,
    },
  });
}

/** Todos los avisos de estado de un pedido comparten tag: el nuevo reemplaza al anterior en el celular. */
const orderPushTag = (orderId: string) => `order-${orderId}`;

/**
 * Aviso push al cliente cuando su pedido cambia de estado (ADR 0054). Solo los cambios que le
 * importan: preparar o marcar listo un envío no le cambia nada. Si cancela él, no se le avisa.
 */
async function enqueueStatusPush(
  tx: Tx,
  row: OrderRow,
  to: OrderStatus,
  actor: { actorType: OrderActorType; reason: string | null },
  refund: boolean,
): Promise<void> {
  if (row.status === OrderStatus.PENDING_PAYMENT || actor.actorType === "CUSTOMER") return;
  const merchant = row.merchantName;
  const refundNote = refund ? " Te devolvemos el pago con tarjeta." : "";
  const why = actor.reason ? ` Motivo: ${actor.reason}.` : "";
  const message: { title: string; body: string } | null =
    to === OrderStatus.ACCEPTED
      ? {
          title: `${merchant} aceptó tu pedido`,
          body: row.scheduledFor ? "Lo van a tener para el horario que elegiste." : "Ya lo están preparando.",
        }
      : to === OrderStatus.READY_FOR_PICKUP
        ? { title: "Tu pedido está listo para retirar", body: `Pasá por ${merchant} y decí el código ${row.code}.` }
        : to === OrderStatus.PICKED_UP_BY_COURIER
          ? { title: "Tu pedido va en camino", body: `Salió de ${merchant}. Seguilo en la app.` }
          : to === OrderStatus.DELIVERED
            ? { title: "¡Llegó tu pedido!", body: `Contanos cómo estuvo ${merchant}.` }
            : to === OrderStatus.DELIVERY_FAILED
              ? { title: "No pudieron entregar tu pedido", body: `${actor.reason ?? "Hubo un problema con la entrega"}. Escribile a ${merchant}.` }
              : to === OrderStatus.REJECTED
                ? { title: `${merchant} no pudo tomar tu pedido`, body: `${why.trim() || "Probá con otro comercio."}${refundNote}`.trim() }
                : to === OrderStatus.CANCELLED
                  ? { title: `${merchant} canceló tu pedido`, body: `${why.trim()}${refundNote}`.trim() || "Abrí el pedido para ver el detalle." }
                  : to === OrderStatus.EXPIRED
                    ? { title: "Tu pedido no se aceptó a tiempo", body: `${merchant} no respondió.${refundNote}`.trim() }
                    : null;
  if (!message) return;
  await skipPendingNotifications(tx, orderPushTag(row.id), "El pedido cambió de nuevo");
  await enqueueNotification(tx, {
    kind: "ORDER_STATUS",
    audience: "CUSTOMER",
    merchantId: row.merchantId,
    orderId: row.id,
    payload: { ...message, url: `/order/${row.id}`, tag: orderPushTag(row.id) },
  });
}

/** Estados del pedido que, con un repartidor de Voyya, los mueve el reparto y no el comercio. */
const BY_COURIER: OrderStatus[] = [OrderStatus.PICKED_UP_BY_COURIER, OrderStatus.DELIVERED, OrderStatus.DELIVERY_FAILED];

// ---------------------------------------------------------------------------
// Reparto (SPEC §9.0, ADR 0014): comandos hacia deliveries y traducción de sus eventos
// ---------------------------------------------------------------------------

/**
 * El comercio pide un repartidor para un pedido con envío: se crea el delivery con los datos
 * necesarios (snapshot) y se publica la oferta. Tarifa sugerida: el costo de envío del pedido.
 */
export async function requestOrderDelivery(
  db: Db,
  merchantId: string,
  orderId: string,
  input: { feeMinor?: number | undefined; offerMinutes?: number | undefined; requirePin?: boolean | undefined },
  userId: string,
): Promise<MerchantView<OrderDto> & { dispatch: DeliveryDto | null }> {
  await getMerchantAccess(db, merchantId, userId);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
      .for("update");
    if (!row) throw notFound("Pedido");
    if (row.fulfillmentType !== FulfillmentType.DELIVERY || !row.deliveryAddressLine) {
      throw conflict("Solo los pedidos con envío necesitan repartidor", { reason: "NOT_DELIVERY" });
    }
    if (!REQUESTABLE.includes(row.status)) {
      throw conflict("Pedí el repartidor después de aceptar el pedido y antes de que salga", { reason: "INVALID_STATUS", status: row.status });
    }
    await offerToCouriers(tx, row, input, userId);
  });
  const [dto] = await loadOrders(db, await db.select().from(orders).where(eq(orders.id, orderId)));
  const dispatch = (await getDeliveriesForOrders(db, [orderId])).get(orderId) ?? null;
  return withMerchantDispatch(dto!, dispatch);
}

/**
 * Publica la oferta del pedido a los repartidores (ADR 0014): la usan «Pedir repartidor» y el
 * pedido automático al marcar listo (ADR 0101). El pedido tiene que ser con envío y con dirección.
 */
async function offerToCouriers(
  tx: Tx,
  row: OrderRow,
  input: { feeMinor?: number | undefined; offerMinutes?: number | undefined; requirePin?: boolean | undefined; teamOnly?: boolean },
  userId: string,
): Promise<void> {
  if (row.fulfillmentType !== FulfillmentType.DELIVERY || !row.deliveryAddressLine) {
    throw conflict("Solo los pedidos con envío necesitan repartidor", { reason: "NOT_DELIVERY" });
  }
  const branch = await getBranchSummary(tx, row.branchId);
  const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, row.id)).orderBy(asc(orderItems.sortOrder));
  const description = items.map((i) => `${i.quantity} × ${i.productName}`).join(", ");
  await requestDelivery(
    tx,
    {
      orderId: row.id,
      reference: row.code,
      merchantId: row.merchantId,
      branchId: row.branchId,
      cityId: branch.cityId,
      pickup: { name: row.merchantName, address: row.branchAddress, phone: branch.phone },
      dropoff: {
        area: row.deliveryZoneName ?? "—",
        address: row.deliveryAddressLine,
        // El repartidor ve en las indicaciones el vuelto que tiene que llevar y si debe pedir DNI (ADR 0037).
        notes: deliveryNotesFor(row),
        location: row.deliveryLat !== null && row.deliveryLng !== null ? { lat: row.deliveryLat, lng: row.deliveryLng } : null,
      },
      recipient: row.recipient ?? { name: row.customerName, phone: row.customerPhone },
      packageDescription: description.length > 300 ? `${description.slice(0, 297)}…` : description,
      // Efectivo sin cobrar: lo cobra el repartidor al entregar y se lo debe al comercio (SPEC §8.3).
      cashToCollectMinor:
        row.paymentMethod === PaymentMethod.CASH && row.paymentStatus === PaymentStatus.PENDING ? row.totalMinor : 0,
      pickupReady: row.status === OrderStatus.READY,
    },
    {
      feeMinor: input.feeMinor ?? row.deliveryFeeMinor,
      offerMinutes: input.offerMinutes ?? DEFAULT_OFFER_MINUTES,
      actorUserId: userId,
      requirePin: input.requirePin ?? true,
      teamOnly: input.teamOnly ?? false,
    },
  );
}

const REQUESTABLE: OrderStatus[] = [OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY];

/**
 * Evento del reparto → estado del pedido (`orderStatusForDeliveryStatus`). Si el repartidor
 * retira un pedido que el comercio todavía no marcó como listo, se lo marca listo primero: el
 * paquete físico ya salió. Cambios que el pedido ya no admite (p. ej. cancelado) se ignoran.
 */
export async function applyDeliveryEvent(tx: Tx, event: DeliveryStatusEvent): Promise<void> {
  if (!event.orderId) return;
  // El repartidor avisó que está llegando (ADR 0054): no cambia el pedido, pero el cliente sale a recibirlo.
  if (event.to === DeliveryStatus.ARRIVING_DROPOFF) {
    const [o] = await tx
      .select({ id: orders.id, merchantId: orders.merchantId, status: orders.status })
      .from(orders)
      .where(eq(orders.id, event.orderId));
    if (o?.status === OrderStatus.PICKED_UP_BY_COURIER) {
      await skipPendingNotifications(tx, orderPushTag(o.id), "El pedido cambió de nuevo");
      await enqueueNotification(tx, {
        kind: "ORDER_STATUS",
        audience: "CUSTOMER",
        merchantId: o.merchantId,
        orderId: o.id,
        payload: { title: "Tu repartidor está llegando", body: "Salí a recibirlo.", url: `/order/${o.id}`, tag: orderPushTag(o.id) },
      });
    }
  }
  const target = orderStatusForDeliveryStatus(event.to);
  if (!target) return;
  const [row] = await tx.select().from(orders).where(eq(orders.id, event.orderId)).for("update");
  if (!row) return;
  const system = { actorType: "SYSTEM" as const, actorUserId: null };
  let current = row;
  if (target === OrderStatus.PICKED_UP_BY_COURIER) {
    for (const step of [OrderStatus.PREPARING, OrderStatus.READY]) {
      if (canTransitionOrder(current.status, step, current.fulfillmentType)) {
        current = await applyTransition(tx, current, step, { ...system, reason: null });
      }
    }
  }
  if (canTransitionOrder(current.status, target, current.fulfillmentType)) {
    await applyTransition(tx, current, target, {
      ...system,
      reason: target === OrderStatus.DELIVERY_FAILED ? (event.reason ?? "El repartidor no pudo entregarlo") : null,
    });
  }
}

/**
 * El comercio confirma que cobró el efectivo o que le llegó la transferencia (SPEC §8.3). Nunca
 * se marca solo. Idempotente: confirmar dos veces no cambia nada.
 */
export async function confirmMerchantPayment(db: Db, merchantId: string, orderId: string, actor: Actor): Promise<MerchantView<OrderDto>> {
  await getMerchantAccess(db, merchantId, actor.userId);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId)))
      .for("update");
    if (!row) throw notFound("Pedido");
    if (row.paymentStatus === PaymentStatus.APPROVED) return;
    if (row.paymentMethod === PaymentMethod.MERCADO_PAGO) {
      throw conflict("Los pagos digitales los confirma el procesador de pagos", { reason: "DIGITAL_PAYMENT" });
    }
    if (!paymentStateMachine.canTransition(row.paymentStatus, PaymentStatus.APPROVED)) {
      throw conflict("Este pago ya no se puede confirmar", { reason: "INVALID_PAYMENT_STATUS", paymentStatus: row.paymentStatus });
    }
    const confirmedAt = new Date();
    await tx
      .update(orders)
      .set({ paymentStatus: PaymentStatus.APPROVED, paymentConfirmedAt: confirmedAt, paymentConfirmedBy: actor.userId })
      .where(eq(orders.id, row.id));
    if (row.status === OrderStatus.PICKED_UP || row.status === OrderStatus.DELIVERED) {
      await accrueServiceFee(tx, row);
    }
    await publishLive(
      tx,
      { topic: `merchant:${row.merchantId}`, event: { type: "orders", orderId: row.id } },
      { topic: `order:${row.id}`, event: { type: "order", orderId: row.id } },
    );
    await recordAudit(tx, actor, {
      action: "order.payment_confirmed",
      entityType: "order",
      entityId: row.id,
      before: { paymentStatus: row.paymentStatus },
      after: { paymentStatus: PaymentStatus.APPROVED, paymentMethod: row.paymentMethod, confirmedAt: confirmedAt.toISOString() },
    });
  });
  return merchantOrder(db, await loadOrder(db, orderId));
}

export async function reportMerchantPaymentDifference(
  db: Db,
  merchantId: string,
  orderId: string,
  actor: Actor,
  input: { collectedMinor: number; reason: string },
): Promise<void> {
  await getMerchantAccess(db, merchantId, actor.userId);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchantId))).for("update");
    if (!row) throw notFound("Pedido");
    if (row.paymentMethod === PaymentMethod.MERCADO_PAGO || row.paymentStatus !== PaymentStatus.PENDING) {
      throw conflict("El pedido no tiene un cobro manual pendiente.");
    }
    if (input.collectedMinor >= row.totalMinor) throw badRequest("El monto recibido debe ser menor que el total.");
    const [previous] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(
      eq(auditLogs.entityType, "order"),
      eq(auditLogs.entityId, orderId),
      eq(auditLogs.action, "order.payment_difference_reported"),
    )).limit(1);
    if (previous) throw conflict("Ya se registró una diferencia para este pedido.");
    await recordAudit(tx, actor, {
      action: "order.payment_difference_reported",
      entityType: "order",
      entityId: orderId,
      after: { ...input, totalMinor: row.totalMinor, paymentMethod: row.paymentMethod },
    });
  });
}

export async function listPaymentDifferences(db: Db) {
  const rows = await db.select({
    orderId: orders.id,
    orderCode: orders.code,
    merchantName: orders.merchantName,
    paymentStatus: orders.paymentStatus,
    reportedAt: auditLogs.createdAt,
    details: auditLogs.after,
  }).from(auditLogs)
    .innerJoin(orders, sql`${orders.id}::text = ${auditLogs.entityId}`)
    .where(and(eq(auditLogs.entityType, "order"), eq(auditLogs.action, "order.payment_difference_reported")))
    .orderBy(desc(auditLogs.createdAt)).limit(100);
  return rows.map(({ reportedAt, details, ...row }) => ({
    ...row,
    ...(details as { collectedMinor: number; totalMinor: number; reason: string }),
    reportedAt: reportedAt.toISOString(),
  }));
}

// ---------------------------------------------------------------------------
// Pedidos programados (ADR 0011)
// ---------------------------------------------------------------------------

export interface BranchSlotsDto {
  timezone: string;
  /** Franjas de 30 min dentro del horario, desde ahora + anticipación hasta el máximo de días. */
  slots: Array<{ startsAt: string; available: boolean }>;
}

/** Franjas para programar un pedido. Vacío si la sucursal no acepta programados. */
export async function listBranchSlots(db: Db, slug: string, branchId: string, now = new Date()): Promise<BranchSlotsDto> {
  const merchant = await findApprovedMerchantBySlug(db, slug, now);
  const branch = merchant?.branches.find((b) => b.id === branchId);
  if (!branch) throw notFound("Sucursal");
  if (!branch.scheduling.enabled) return { timezone: branch.timezone, slots: [] };

  const slots = scheduleSlots(branchRanges(branch), branch.timezone, now, { ...branch.scheduling, closures: branch.closures });
  const capacity = branch.scheduling.slotCapacity;
  const taken = new Map<number, number>();
  if (capacity !== null && slots.length > 0) {
    const rows = await db
      .select({ at: orders.scheduledFor, n: count() })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, branch.id),
          gte(orders.scheduledFor, slots[0]!),
          lte(orders.scheduledFor, slots.at(-1)!),
          notInArray(orders.status, RELEASES_SLOT),
        ),
      )
      .groupBy(orders.scheduledFor);
    for (const r of rows) if (r.at) taken.set(r.at.getTime(), r.n);
  }
  return {
    timezone: branch.timezone,
    slots: slots.map((s) => ({
      startsAt: s.toISOString(),
      available: capacity === null || (taken.get(s.getTime()) ?? 0) < capacity,
    })),
  };
}

// ---------------------------------------------------------------------------
// Avisos al comercio (SPEC §10)
// ---------------------------------------------------------------------------

/**
 * Marca pedidos como vistos por el comercio (apaga la alarma). Solo afecta pedidos del comercio
 * que todavía no estaban vistos; repetir la llamada no cambia nada. Devuelve cuántos marcó.
 */
export async function acknowledgeMerchantOrders(
  db: Db,
  merchantId: string,
  userId: string,
  orderIds: string[],
): Promise<{ acknowledged: number }> {
  await getMerchantAccess(db, merchantId, userId);
  if (orderIds.length === 0) return { acknowledged: 0 };
  const rows = await db
    .update(orders)
    .set({ acknowledgedAt: new Date() })
    .where(and(eq(orders.merchantId, merchantId), inArray(orders.id, orderIds), isNull(orders.acknowledgedAt)))
    .returning({ id: orders.id });
  return { acknowledged: rows.length };
}

export interface MerchantOrdersPulse {
  /** Cambia cada vez que cambia algún pedido del comercio: si es distinto al anterior, hay que recargar. */
  version: string;
  activeCount: number;
  /** Pedidos esperando confirmación, del más antiguo al más nuevo. */
  waiting: Array<{ id: string; code: string; createdAt: string; acceptDeadlineAt: string | null; acknowledged: boolean }>;
}

/**
 * Resumen liviano para consultar seguido (cada pocos segundos) sin traer los pedidos completos.
 * El tablero recarga solo cuando cambia `version` y hace sonar la alarma mientras haya pedidos sin ver.
 */
export async function getMerchantOrdersPulse(db: Db, merchantId: string, userId: string): Promise<MerchantOrdersPulse> {
  await getMerchantAccess(db, merchantId, userId);
  // Dos consultas en vez de una: así cada una sale de un índice y no recorre todo el historial del comercio.
  const [[last], [active], waiting, deliveriesVersion] = await Promise.all([
    db.select({ update: max(orders.updatedAt) }).from(orders).where(eq(orders.merchantId, merchantId)),
    db
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.merchantId, merchantId), inArray(orders.status, ACTIVE_ORDER_STATUSES))),
    db
      .select({ id: orders.id, code: orders.code, createdAt: orders.createdAt, acceptDeadlineAt: orders.acceptDeadlineAt, acknowledgedAt: orders.acknowledgedAt })
      .from(orders)
      .where(and(eq(orders.merchantId, merchantId), eq(orders.status, OrderStatus.PLACED)))
      .orderBy(asc(orders.createdAt)),
    // Un repartidor que acepta o avanza no cambia el pedido, pero el tablero tiene que enterarse.
    lastDeliveryChange(db, merchantId),
  ]);
  return {
    version: `${last?.update?.toISOString() ?? "0"}:${active?.n ?? 0}|${deliveriesVersion}`,
    activeCount: active?.n ?? 0,
    waiting: waiting.map((w) => ({
      id: w.id,
      code: w.code,
      createdAt: w.createdAt.toISOString(),
      acceptDeadlineAt: w.acceptDeadlineAt?.toISOString() ?? null,
      acknowledged: w.acknowledgedAt !== null,
    })),
  };
}

export const EXPIRED_REASON = "El comercio no respondió a tiempo";

/**
 * Vence los pedidos que siguen esperando confirmación pasado su plazo (SPEC §7.1 paso 7).
 * Idempotente y seguro con varias instancias: toma las filas con SKIP LOCKED y revalida el estado
 * dentro de la transacción. Devuelve cuántos venció.
 */
// ---------------------------------------------------------------------------
// Pago con tarjeta (ADR 0021): lo usa el módulo de pagos
// ---------------------------------------------------------------------------

export type PaidOrderCancelledListener = (tx: Tx, event: { orderId: string; reason: string }) => Promise<void>;
const paidCancelListeners = new Set<PaidOrderCancelledListener>();

/** Pagos se suscribe para devolver el dinero cuando un pedido pagado no sigue (lo conecta app.ts). */
export function onPaidOrderCancelled(listener: PaidOrderCancelledListener): void {
  paidCancelListeners.add(listener);
}

/** Tiempo para pagar un pedido con tarjeta antes de que venza. */
export const UNPAID_ORDER_TTL_MS = 30 * 60 * 1000;

/**
 * Pago aprobado: el pedido pasa a «esperando confirmación» del comercio, con su plazo, y recién
 * ahora suena la alarma (SPEC §7.1 paso 6). Idempotente: si ya no está esperando pago, no hace nada.
 */
export async function markOrderPaid(tx: Tx, orderId: string, opts: { acceptTimeoutMs?: number; now?: Date } = {}): Promise<boolean> {
  const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!row || row.status !== OrderStatus.PENDING_PAYMENT) return false;
  const now = opts.now ?? new Date();
  await tx
    .update(orders)
    .set({
      paymentStatus: PaymentStatus.APPROVED,
      paymentConfirmedAt: now,
      acceptDeadlineAt: acceptDeadline(now, opts.acceptTimeoutMs ?? DEFAULT_ACCEPT_TIMEOUT_MS, row.scheduledFor),
    })
    .where(eq(orders.id, row.id));
  const [fresh] = await tx.select().from(orders).where(eq(orders.id, row.id));
  await applyTransition(tx, fresh!, OrderStatus.PLACED, { actorType: "SYSTEM", actorUserId: null, reason: null });
  await enqueueOrderPlaced(tx, {
    id: row.id,
    code: row.code,
    merchantId: row.merchantId,
    merchantName: row.merchantName,
    customerName: row.customerName,
    fulfillmentType: row.fulfillmentType,
    totalMinor: row.totalMinor,
    scheduledFor: row.scheduledFor,
  });
  return true;
}

/** Bloquea el pedido: los cobros y las devoluciones del mismo pedido se procesan de a uno. */
export async function lockOrder(tx: Tx, orderId: string): Promise<void> {
  await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).for("update");
}

/** El proveedor confirmó (o rechazó) un reembolso: se refleja en el pago del pedido. */
export async function setOrderPaymentStatus(tx: Tx, orderId: string, status: PaymentStatus): Promise<void> {
  await tx.update(orders).set({ paymentStatus: status }).where(eq(orders.id, orderId));
}

/** Pedidos con tarjeta sin pagar a los 30 minutos: vencen (el cliente puede volver a pedir). */
export async function expireUnpaidOrders(db: Db, now = new Date(), batchSize = 50): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.status, OrderStatus.PENDING_PAYMENT), lte(orders.createdAt, new Date(now.getTime() - UNPAID_ORDER_TTL_MS))))
      .limit(batchSize)
      .for("update", { skipLocked: true });
    for (const row of due) {
      await applyTransition(tx, row, OrderStatus.EXPIRED, { actorType: "SYSTEM", actorUserId: null, reason: "No se completó el pago" });
    }
    return due.length;
  });
}

export async function expireOverdueOrders(db: Db, now = new Date(), batchSize = 50): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.status, OrderStatus.PLACED), lte(orders.acceptDeadlineAt, now)))
      .orderBy(asc(orders.acceptDeadlineAt))
      .limit(batchSize)
      .for("update", { skipLocked: true });
    for (const row of due) {
      await applyTransition(tx, row, OrderStatus.EXPIRED, { actorType: "SYSTEM", actorUserId: null, reason: EXPIRED_REASON });
    }
    return due.length;
  });
}

// ---------------------------------------------------------------------------
// Para calificaciones (ADR 0031)
// ---------------------------------------------------------------------------

const COMPLETED_STATUSES: OrderStatus[] = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];

/** Cuándo se entregó o se retiró cada pedido (null si todavía no). */
export async function completedAtFor(db: DbOrTx, orderIds: string[]): Promise<Map<string, Date>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ orderId: orderEvents.orderId, at: max(orderEvents.createdAt) })
    .from(orderEvents)
    .where(and(inArray(orderEvents.orderId, orderIds), inArray(orderEvents.toStatus, COMPLETED_STATUSES)))
    .groupBy(orderEvents.orderId);
  return new Map(rows.filter((r) => r.at).map((r) => [r.orderId, r.at as Date]));
}

/**
 * El pedido que el cliente quiere calificar: tiene que ser suyo (si no, 404) y estar entregado o
 * retirado (409 ORDER_NOT_COMPLETED).
 */
export async function getRatableOrder(db: DbOrTx, orderId: string, userId: string) {
  const [row] = await db
    .select({ id: orders.id, code: orders.code, merchantId: orders.merchantId, status: orders.status, customerUserId: orders.customerUserId })
    .from(orders)
    .where(eq(orders.id, orderId));
  if (!row || row.customerUserId !== userId) throw notFound("Pedido");
  const completedAt = (await completedAtFor(db, [orderId])).get(orderId);
  if (!COMPLETED_STATUSES.includes(row.status) || !completedAt) {
    throw conflict("Podés calificar cuando el pedido esté entregado o retirado", { reason: "ORDER_NOT_COMPLETED" });
  }
  return { orderId: row.id, code: row.code, merchantId: row.merchantId, completedAt };
}

/** Ventana, tope y mínimo de «Lo más pedido» (menú público). */
export const POPULAR_PRODUCTS = { days: 14, limit: 6, minOrders: 3 } as const;

/** Popularity by distinct completed orders at the requested city's branches, not by units. */
export async function popularCityProductCounts(db: DbOrTx, branchIds: string[], now = new Date()) {
  if (!branchIds.length) return [];
  const since = new Date(now.getTime() - POPULAR_PRODUCTS.days * 24 * 60 * 60 * 1000);
  const completed = [OrderStatus.DELIVERED, OrderStatus.PICKED_UP];
  const orderCount = sql<number>`count(distinct ${orders.id})::int`;
  const rows = await db.select({ productId: orderItems.productId, orderCount }).from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(orderEvents, eq(orderEvents.orderId, orders.id))
    .where(and(inArray(orders.branchId, branchIds), isNotNull(orderItems.productId),
      inArray(orders.status, completed), inArray(orderEvents.toStatus, completed),
      gte(orderEvents.createdAt, since), lte(orderEvents.createdAt, now)))
    .groupBy(orderItems.productId)
    .having(sql`count(distinct ${orders.id}) >= ${POPULAR_PRODUCTS.minOrders}`)
    .orderBy(desc(orderCount), asc(orderItems.productId));
  return rows.map((row) => ({ productId: row.productId!, orderCount: row.orderCount }));
}

/**
 * «Lo más pedido» de un comercio: sus productos en más pedidos completados (entregados o retirados)
 * de los últimos 14 días (hoja Decisiones del backlog). Cuenta pedidos, no unidades, para que un pedido grande no mande; con
 * menos de 3 pedidos un producto no entra (con pocos datos el ranking no dice nada). Solo ids:
 * quien llama los cruza con el menú, que ya filtra lo inactivo.
 */
export async function popularProductIds(db: DbOrTx, merchantId: string, now = new Date()): Promise<string[]> {
  const since = new Date(now.getTime() - POPULAR_PRODUCTS.days * 24 * 60 * 60 * 1000);
  const orderCount = sql<number>`count(distinct ${orderItems.orderId})::int`;
  const rows = await db
    .select({ productId: orderItems.productId, orders: orderCount })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(
        eq(orders.merchantId, merchantId),
        inArray(orders.status, [OrderStatus.DELIVERED, OrderStatus.PICKED_UP]),
        gte(orders.createdAt, since),
        sql`${orderItems.productId} IS NOT NULL`,
      ),
    )
    .groupBy(orderItems.productId)
    .having(sql`count(distinct ${orderItems.orderId}) >= ${POPULAR_PRODUCTS.minOrders}`)
    .orderBy(desc(orderCount), asc(orderItems.productId))
    .limit(POPULAR_PRODUCTS.limit);
  return rows.map((r) => r.productId!);
}

/** Pedidos del cliente que siguen en curso: mientras haya alguno, no puede borrar su cuenta. */
const ACTIVE_FOR_CUSTOMER: OrderStatus[] = (Object.values(OrderStatus) as OrderStatus[]).filter(
  (s) => !isOrderFinal(s) && s !== OrderStatus.DRAFT && s !== OrderStatus.QUOTED,
);

export async function countActiveCustomerOrders(db: DbOrTx, userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(orders)
    .where(and(eq(orders.customerUserId, userId), inArray(orders.status, ACTIVE_FOR_CUSTOMER)));
  return row?.n ?? 0;
}

/** Texto que reemplaza los datos personales de un pedido cuando el cliente borra su cuenta. */
export const DELETED_CUSTOMER_NAME = "Cuenta eliminada";
export const DELETED_ADDRESS = "Dirección eliminada";

/**
 * Cuenta borrada: sus pedidos quedan para el comercio y la contabilidad (montos, productos,
 * comisión), sin nombre, teléfono, dirección ni notas, y desvinculados del usuario. Devuelve los ids.
 */
export async function anonymizeCustomerOrders(tx: DbOrTx, userId: string): Promise<string[]> {
  const rows = await tx
    .update(orders)
    .set({
      customerUserId: null,
      customerName: DELETED_CUSTOMER_NAME,
      customerPhone: "",
      recipient: null,
      // El check pide una dirección en los envíos: queda el texto genérico.
      deliveryAddressLine: sql`CASE WHEN ${orders.fulfillmentType} = 'DELIVERY' THEN ${DELETED_ADDRESS} ELSE NULL END`,
      deliveryAddressNotes: null,
      deliveryLat: null,
      deliveryLng: null,
      notes: null,
    })
    .where(eq(orders.customerUserId, userId))
    .returning({ id: orders.id });
  return rows.map((r) => r.id);
}

/** Indicaciones del reparto: las del cliente, el vuelto que hay que llevar y el aviso de +18 (ADR 0037). */
function deliveryNotesFor(row: OrderRow): string | null {
  const cashPending = row.paymentMethod === PaymentMethod.CASH && row.paymentStatus === PaymentStatus.PENDING;
  return buildDeliveryNotes({
    address: row.deliveryAddressNotes,
    paysWithMinor: cashPending ? row.cashPaysWithMinor : null,
    totalMinor: row.totalMinor,
    askId: Boolean(row.ageConfirmed),
  });
}

// ---------------------------------------------------------------------------
// Control de fugas (ADR 0038)
// ---------------------------------------------------------------------------

/** El cliente contesta si el comercio le entregó igual el pedido que canceló o rechazó. */
export async function answerLeakCheck(
  db: Db,
  orderId: string,
  token: string | undefined,
  secret: string,
  delivered: boolean,
  now = new Date(),
): Promise<{ answer: LeakCheckAnswer }> {
  assertTrackingToken(secret, orderId, token);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!row) throw notFound("Pedido");
    const events = await tx.select().from(orderEvents).where(eq(orderEvents.orderId, orderId));
    const check = leakCheckOf(row, events, now);
    if (!check) throw conflict("Este pedido no lo canceló el comercio", { reason: "LEAK_CHECK_NOT_APPLICABLE" });
    if (check.answer !== null) throw conflict("Ya nos contaste qué pasó con este pedido", { reason: "LEAK_CHECK_ANSWERED" });
    if (check.askableUntil === null) throw conflict("Pasó el plazo para contarnos", { reason: "LEAK_CHECK_CLOSED" });
    const answer = delivered ? LeakCheckAnswer.DELIVERED : LeakCheckAnswer.NOT_DELIVERED;
    await tx.update(orders).set({ leakCheckAnswer: answer, leakCheckAnsweredAt: now }).where(eq(orders.id, orderId));
    return { answer };
  });
}

/** Umbrales del aviso al admin (backlog 18.1). La tasa se mira desde 10 pedidos para no alarmar con 1 de 3. */
export const CANCELLATION_ALERT = { ratePct: 10, minOrdersForRate: 10, perWeek: 3 } as const;

export interface CancellationMetricsDto {
  merchant: { id: string; name: string };
  /** Pedidos que le llegaron (pasaron a «nuevo») en el período. */
  receivedOrders: number;
  /** Rechazados o cancelados por el comercio en el período. */
  merchantCancellations: number;
  cancellationRatePct: number | null;
  /** Rechazados o cancelados por el comercio en los últimos 7 días. */
  lastWeekCancellations: number;
  /** Clientes que dijeron que se lo entregaron igual. */
  possibleLeaks: number;
  /** Advertencias por cancelaciones vigentes (0 a 3). */
  strikes: number;
  /** Para revisar: tasa sobre el umbral, 3 o más en una semana, alguna posible fuga o un patrón sospechoso. */
  flagged: boolean;
}

/** El mismo cliente con 2 o más pedidos cancelados por el mismo comercio (backlog 18.3). */
export interface RepeatPairDto {
  merchant: { id: string; name: string };
  customerName: string;
  customerPhone: string;
  cancellations: number;
  codes: string[];
}

/** Pedido cancelado por el comercio que igual retiró o entregó un repartidor (backlog 18.3). */
export interface CancelledAfterPickupDto {
  orderId: string;
  code: string;
  merchant: { id: string; name: string };
  cancelledAt: string;
}

export interface PossibleLeakDto {
  orderId: string;
  code: string;
  merchant: { id: string; name: string };
  totalMinor: number;
  cancelledAt: string;
  cancelReason: string | null;
  answeredAt: string;
}

/** Tasa de cancelación por comercio y pedidos marcados como posible fuga (backlog 18.1 y 18.2). */
export async function cancellationReport(
  db: DbOrTx,
  days: number,
  now = new Date(),
): Promise<{
  merchants: CancellationMetricsDto[];
  possibleLeaks: PossibleLeakDto[];
  repeatPairs: RepeatPairDto[];
  cancelledAfterPickup: CancelledAfterPickupDto[];
}> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const events = await db
    .select({
      orderId: orderEvents.orderId,
      toStatus: orderEvents.toStatus,
      actorType: orderEvents.actorType,
      createdAt: orderEvents.createdAt,
      merchantId: orders.merchantId,
      code: orders.code,
      customerUserId: orders.customerUserId,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
    })
    .from(orderEvents)
    .innerJoin(orders, eq(orders.id, orderEvents.orderId))
    .where(
      and(
        gte(orderEvents.createdAt, since),
        inArray(orderEvents.toStatus, [OrderStatus.PLACED, OrderStatus.REJECTED, OrderStatus.CANCELLED]),
      ),
    );
  const leaks = await db
    .select()
    .from(orders)
    .where(and(eq(orders.leakCheckAnswer, LeakCheckAnswer.DELIVERED), gte(orders.leakCheckAnsweredAt, since)));

  const cancels = events.filter(
    (e) => e.actorType === "MERCHANT" && (e.toStatus === OrderStatus.REJECTED || e.toStatus === OrderStatus.CANCELLED),
  );
  const ids = [...new Set([...events.map((e) => e.merchantId), ...leaks.map((l) => l.merchantId)])];
  const [names, strikes, pickedUp] = await Promise.all([
    getMerchantNames(db, ids),
    activeStrikes(db, ids, now),
    orderIdsPickedUpByCourier(db, [...new Set(cancels.map((c) => c.orderId))]),
  ]);
  const merchantRef = (id: string) => ({ id, name: names.get(id) ?? "—" });

  // Patrones (18.3): el mismo cliente con 2 o más cancelaciones del mismo comercio. Las cuentas son
  // obligatorias (ADR 0026); un pedido viejo sin cuenta se agrupa por teléfono.
  const pairs = new Map<string, typeof cancels>();
  for (const c of cancels) {
    if (!c.customerUserId && !c.customerPhone) continue;
    const key = `${c.merchantId}|${c.customerUserId ?? c.customerPhone}`;
    pairs.set(key, [...(pairs.get(key) ?? []), c]);
  }
  const repeatPairs = [...pairs.values()]
    .filter((list) => new Set(list.map((c) => c.orderId)).size >= 2)
    .map((list): RepeatPairDto => {
      const last = list[list.length - 1]!;
      return {
        merchant: merchantRef(last.merchantId),
        customerName: last.customerName,
        customerPhone: last.customerPhone,
        cancellations: new Set(list.map((c) => c.orderId)).size,
        codes: [...new Set(list.map((c) => c.code))],
      };
    })
    .sort((a, b) => b.cancellations - a.cancellations);
  const cancelledAfterPickup = cancels
    .filter((c) => pickedUp.has(c.orderId))
    .map((c): CancelledAfterPickupDto => ({ orderId: c.orderId, code: c.code, merchant: merchantRef(c.merchantId), cancelledAt: c.createdAt.toISOString() }))
    .sort((a, b) => b.cancelledAt.localeCompare(a.cancelledAt));
  const withPattern = new Set([...repeatPairs.map((p) => p.merchant.id), ...cancelledAfterPickup.map((p) => p.merchant.id)]);

  const merchants = ids
    .map((id): CancellationMetricsDto => {
      const mine = events.filter((e) => e.merchantId === id);
      const received = new Set(mine.filter((e) => e.toStatus === OrderStatus.PLACED).map((e) => e.orderId)).size;
      const myCancels = cancels.filter((e) => e.merchantId === id);
      const lastWeek = myCancels.filter((e) => e.createdAt >= weekAgo).length;
      const possibleLeaks = leaks.filter((l) => l.merchantId === id).length;
      const rate = received > 0 ? Math.round((myCancels.length / received) * 1000) / 10 : null;
      return {
        merchant: merchantRef(id),
        receivedOrders: received,
        merchantCancellations: myCancels.length,
        cancellationRatePct: rate,
        lastWeekCancellations: lastWeek,
        possibleLeaks,
        strikes: strikes.get(id)?.length ?? 0,
        flagged:
          (rate !== null && received >= CANCELLATION_ALERT.minOrdersForRate && rate > CANCELLATION_ALERT.ratePct) ||
          lastWeek >= CANCELLATION_ALERT.perWeek ||
          possibleLeaks > 0 ||
          withPattern.has(id),
      };
    })
    .sort((a, b) => Number(b.flagged) - Number(a.flagged) || (b.cancellationRatePct ?? -1) - (a.cancellationRatePct ?? -1));

  const leakEvents = leaks.length
    ? await db.select().from(orderEvents).where(inArray(orderEvents.orderId, leaks.map((l) => l.id)))
    : [];
  const possibleLeaks = leaks
    .map((l): PossibleLeakDto => {
      const cancel = merchantCancelEvent(leakEvents.filter((e) => e.orderId === l.id));
      return {
        orderId: l.id,
        code: l.code,
        merchant: { id: l.merchantId, name: names.get(l.merchantId) ?? l.merchantName },
        totalMinor: l.totalMinor,
        cancelledAt: (cancel?.createdAt ?? l.updatedAt).toISOString(),
        cancelReason: cancel?.reason ?? l.statusReason,
        answeredAt: l.leakCheckAnsweredAt!.toISOString(),
      };
    })
    .sort((a, b) => b.answeredAt.localeCompare(a.answeredAt));

  return { merchants, possibleLeaks, repeatPairs, cancelledAfterPickup };
}

/** Minutos desde que acepta en los que el comercio todavía puede cancelar solo (ADR 0038). */
export const MERCHANT_CANCEL_WINDOW_MINUTES = 5;

/**
 * Voyya cancela un pedido en curso a pedido del comercio, pasado el plazo (ADR 0038). Se busca por
 * comercio y código; cuenta como cancelación del comercio (tasa y pregunta al cliente).
 */
export async function cancelOrderByAdmin(
  db: Db,
  input: { merchantId: string; code: string; reason: string },
  actorUserId: string,
): Promise<OrderDto> {
  const code = input.code.trim().toUpperCase();
  const id = await db.transaction(async (tx) => {
    const candidates = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.merchantId, input.merchantId), eq(orders.code, code)))
      .for("update");
    const open = candidates.filter((o) => canTransitionOrder(o.status, OrderStatus.CANCELLED, o.fulfillmentType));
    if (open.length === 0) throw notFound("Pedido en curso con ese código");
    if (open.length > 1) throw conflict("Hay más de un pedido en curso con ese código", { reason: "AMBIGUOUS_CODE" });
    const row = open[0]!;
    const reason = `Cancelado por Voyya a pedido del comercio: ${input.reason.trim()}`;
    await cancelDeliveriesForOrder(tx, row.id, reason);
    await applyTransition(tx, row, OrderStatus.CANCELLED, { actorType: "MERCHANT", actorUserId, reason });
    return row.id;
  });
  return loadOrder(db, id);
}

/**
 * Origen del pedido (ADR 0050), solo si el banner o la oferta son de ese comercio. Un origen que no
 * corresponde se descarta sin error: es una métrica y nunca puede impedir un pedido.
 */
async function resolveSource(db: DbOrTx, source: CreateOrderInput["source"], merchantId: string): Promise<CreateOrderInput["source"]> {
  if (!source) return undefined;
  const ok =
    source.kind === OrderSourceKind.BANNER
      ? await isMerchantBanner(db, source.id, merchantId)
      : source.kind === OrderSourceKind.CAMPAIGN
        ? await isCampaign(db, source.id)
        : await isMerchantOffer(db, source.id, merchantId);
  return ok ? source : undefined;
}
