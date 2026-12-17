import { isOrderFinal, OrderStatus, PaymentStatus } from "@pedilo/domain";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";

import type { DbOrTx } from "../../db/client";
import { merchants } from "../merchants/schema";
import { UNSEEN_ALERT_MS } from "../notifications/service";
import { orderEvents, orders } from "../orders/schema";
import { mpWebhookEvents, payments, refunds } from "../payments/schema";

/**
 * Pedidos en vivo y alertas del admin (backlog 12.2 y 13.2, ADR 0060). Una sola consulta liviana
 * que el panel repite cada pocos segundos:
 * - **Pedidos sin aceptar**: los que esperan al comercio. Si nadie del comercio los vio en
 *   `UNSEEN_ALERT_MS`, son alerta: el admin llama al comercio.
 * - **Reembolsos bloqueados**: pagos que Mercado Pago no pudo devolver (saldo insuficiente) o que
 *   quedaron para revisión manual.
 * - **Webhooks con error**: avisos de Mercado Pago que fallaron o siguen sin procesar.
 */

/** Un webhook sin procesar pasado este tiempo cuenta como trabado. */
const WEBHOOK_STUCK_MS = 5 * 60 * 1000;
/** Ventana de los webhooks con error que se muestran. */
const WEBHOOK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ROWS = 50;

export interface LiveWaitingOrderDto {
  orderId: string;
  code: string;
  merchant: { id: string; name: string; phone: string };
  totalMinor: number;
  scheduledFor: string | null;
  /** Cuándo llegó al comercio (pasó a PLACED; con tarjeta, al aprobarse el pago). */
  placedAt: string;
  acceptDeadlineAt: string | null;
  seenAt: string | null;
  /** Nadie del comercio lo vio en 3 minutos. */
  alert: boolean;
}

export interface LiveBlockedRefundDto {
  paymentId: string;
  orderId: string;
  code: string;
  merchant: { id: string; name: string; phone: string };
  status: string;
  amountMinor: number;
  refundedMinor: number;
  lastError: string | null;
  updatedAt: string;
}

export interface LiveWebhookErrorDto {
  id: string;
  topic: string;
  dataId: string;
  error: string | null;
  createdAt: string;
}

export interface AdminLiveBoard {
  generatedAt: string;
  /** Pedidos en curso por estado (sin los terminados). */
  activeByStatus: Array<{ status: string; count: number }>;
  waiting: LiveWaitingOrderDto[];
  /** Cuántos de `waiting` son alerta. */
  alertCount: number;
  blockedRefunds: LiveBlockedRefundDto[];
  webhookErrors: LiveWebhookErrorDto[];
}

const BLOCKED_PAYMENT_STATUSES: PaymentStatus[] = [PaymentStatus.REFUND_BLOCKED, PaymentStatus.MANUAL_REVIEW];

/** La última devolución del pago falló. El pago sigue aprobado: lo bloqueado es la devolución. */
const lastRefundFailed = sql`(select ${refunds.status} from ${refunds} where ${refunds.paymentId} = ${payments.id} order by ${refunds.createdAt} desc limit 1) = 'FAILED'`;

export async function adminLiveBoard(db: DbOrTx, now = new Date()): Promise<AdminLiveBoard> {
  const inCourse = Object.values(OrderStatus).filter((s) => !isOrderFinal(s) && s !== OrderStatus.DRAFT && s !== OrderStatus.QUOTED);
  const merchantRef = { id: merchants.id, name: merchants.displayName, phone: merchants.contactPhone };

  const [active, waitingRows, blocked, webhooks] = await Promise.all([
    db
      .select({ status: orders.status, count: count() })
      .from(orders)
      .where(inArray(orders.status, inCourse))
      .groupBy(orders.status),
    db
      .select({
        orderId: orders.id,
        code: orders.code,
        merchant: merchantRef,
        totalMinor: orders.totalMinor,
        scheduledFor: orders.scheduledFor,
        createdAt: orders.createdAt,
        acceptDeadlineAt: orders.acceptDeadlineAt,
        seenAt: orders.acknowledgedAt,
      })
      .from(orders)
      .innerJoin(merchants, eq(merchants.id, orders.merchantId))
      .where(eq(orders.status, OrderStatus.PLACED))
      .orderBy(asc(orders.createdAt))
      .limit(MAX_ROWS),
    db
      .select({
        paymentId: payments.id,
        orderId: payments.orderId,
        code: orders.code,
        merchant: merchantRef,
        status: payments.status,
        amountMinor: payments.amountMinor,
        refundedMinor: payments.refundedMinor,
        updatedAt: payments.updatedAt,
      })
      .from(payments)
      .innerJoin(orders, eq(orders.id, payments.orderId))
      .innerJoin(merchants, eq(merchants.id, payments.merchantId))
      .where(
        or(
          inArray(payments.status, BLOCKED_PAYMENT_STATUSES),
          // Primero los que tuvieron alguna devolución fallida: solo a esos se les busca cuál fue la última.
          and(inArray(payments.id, db.select({ id: refunds.paymentId }).from(refunds).where(eq(refunds.status, "FAILED"))), lastRefundFailed),
        ),
      )
      .orderBy(desc(payments.updatedAt))
      .limit(MAX_ROWS),
    db
      .select({
        id: mpWebhookEvents.id,
        topic: mpWebhookEvents.topic,
        dataId: mpWebhookEvents.dataId,
        error: mpWebhookEvents.error,
        createdAt: mpWebhookEvents.createdAt,
      })
      .from(mpWebhookEvents)
      .where(
        and(
          gte(mpWebhookEvents.createdAt, new Date(now.getTime() - WEBHOOK_WINDOW_MS)),
          or(
            isNotNull(mpWebhookEvents.error),
            and(isNull(mpWebhookEvents.processedAt), lt(mpWebhookEvents.createdAt, new Date(now.getTime() - WEBHOOK_STUCK_MS))),
          ),
        ),
      )
      .orderBy(desc(mpWebhookEvents.createdAt))
      .limit(MAX_ROWS),
  ]);

  // Con tarjeta el pedido se crea antes de pagar: lo que cuenta es cuándo llegó al comercio.
  const waitingIds = waitingRows.map((w) => w.orderId);
  const blockedIds = blocked.map((b) => b.paymentId);
  const [placedEvents, refundErrors] = await Promise.all([
    waitingIds.length === 0
      ? []
      : db
          .select({ orderId: orderEvents.orderId, createdAt: orderEvents.createdAt })
          .from(orderEvents)
          .where(and(inArray(orderEvents.orderId, waitingIds), eq(orderEvents.toStatus, OrderStatus.PLACED))),
    blockedIds.length === 0
      ? []
      : db
          .select({ paymentId: refunds.paymentId, lastError: refunds.lastError, updatedAt: refunds.updatedAt })
          .from(refunds)
          .where(and(inArray(refunds.paymentId, blockedIds), isNotNull(refunds.lastError)))
          .orderBy(desc(refunds.updatedAt)),
  ]);
  const placedAt = new Map<string, Date>();
  for (const e of placedEvents) {
    const prev = placedAt.get(e.orderId);
    if (!prev || e.createdAt > prev) placedAt.set(e.orderId, e.createdAt);
  }
  const lastRefundError = new Map<string, string>();
  for (const r of refundErrors) if (!lastRefundError.has(r.paymentId)) lastRefundError.set(r.paymentId, r.lastError!);

  const waiting = waitingRows
    .map((w): LiveWaitingOrderDto => {
      const placed = placedAt.get(w.orderId) ?? w.createdAt;
      return {
        orderId: w.orderId,
        code: w.code,
        merchant: w.merchant,
        totalMinor: w.totalMinor,
        scheduledFor: w.scheduledFor?.toISOString() ?? null,
        placedAt: placed.toISOString(),
        acceptDeadlineAt: w.acceptDeadlineAt?.toISOString() ?? null,
        seenAt: w.seenAt?.toISOString() ?? null,
        alert: w.seenAt === null && now.getTime() - placed.getTime() >= UNSEEN_ALERT_MS,
      };
    })
    // Las alertas primero; dentro de cada grupo, el que más espera.
    .sort((a, b) => Number(b.alert) - Number(a.alert) || a.placedAt.localeCompare(b.placedAt));

  return {
    generatedAt: now.toISOString(),
    activeByStatus: active.map((a) => ({ status: a.status, count: a.count })).sort((a, b) => b.count - a.count),
    waiting,
    alertCount: waiting.filter((w) => w.alert).length,
    blockedRefunds: blocked.map((b) => ({
      paymentId: b.paymentId,
      orderId: b.orderId,
      code: b.code,
      merchant: b.merchant,
      status: BLOCKED_PAYMENT_STATUSES.includes(b.status) ? b.status : PaymentStatus.REFUND_BLOCKED,
      amountMinor: b.amountMinor,
      refundedMinor: b.refundedMinor,
      lastError: lastRefundError.get(b.paymentId) ?? null,
      updatedAt: b.updatedAt.toISOString(),
    })),
    webhookErrors: webhooks.map((w) => ({
      id: w.id,
      topic: w.topic,
      dataId: w.dataId,
      error: w.error,
      createdAt: w.createdAt.toISOString(),
    })),
  };
}
