import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { OrderStatus, PaymentMethod, PaymentStatus } from "@pedilo/domain";
import { and, asc, desc, eq, gte, inArray, isNull, lte, max, ne, notExists, or, sql } from "drizzle-orm";

import type { Db, DbOrTx, Tx } from "../../db/client";
import { AppError, badRequest, conflict } from "../../lib/errors";
import type { SecretBox } from "../../lib/secret-box";
import { type Actor, recordAudit } from "../audit/service";
import { getMerchantAccess, setAcceptsMercadoPago } from "../merchants/service";
import { handlePlatformPayment } from "../billing/merchant-debt";
import {
  getOrderClaimSummary,
  getOrderClaimSummaryForCustomer,
  lockOrder,
  markOrderPaid,
  type OrderClaimSummary,
  setOrderPaymentStatus,
} from "../orders/service";
import { orders } from "../orders/schema";
import { GatewayError, type PaymentGateway, type ProviderPayment } from "./gateway";
import {
  merchantMpAccounts,
  type MerchantMpAccountRow,
  mpOauthStates,
  mpWebhookEvents,
  type PaymentRow,
  payments,
  refunds,
  type RefundRow,
} from "./schema";

/**
 * Pagos con Mercado Pago, Split 1:1 (SPEC §8.1, ADR 0021).
 *
 * - El comercio conecta su cuenta por OAuth; sus tokens se guardan cifrados y se renuevan.
 * - Se cobra con el token del comercio y la comisión de Voyya como `application_fee`, todo
 *   calculado en el servidor desde el pedido (nunca desde el navegador).
 * - El pedido pasa a «esperando confirmación» solo con el pago aprobado por el proveedor.
 * - Los reembolsos se encolan en la transacción del hecho y un worker los manda; hasta que el
 *   proveedor confirma no hay éxito (SPEC §8.2).
 * - Un pedido se cobra una sola vez: los intentos se abren con el pedido bloqueado, uno sin
 *   respuesta del proveedor queda en revisión (nunca rechazado), y un pago aprobado que llega tarde
 *   o repetido se devuelve solo.
 */

export interface PaymentsContext {
  gateway: PaymentGateway;
  box: SecretBox;
  publicKey: string;
  /** URL pública del webhook (null en local sin túnel: se confirma por consulta). */
  notificationUrl: string | null;
  acceptTimeoutMs?: number;
  /** Cuenta de Voyya para cobrarles a los comercios (ADR 0068). Null = sin link de pago. */
  platformAccessToken?: string | null;
  /** Panel del comercio, para volver después de pagar. */
  panelUrl?: string;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
/** Se renueva el token del comercio si vence en menos de esto. */
const REFRESH_MARGIN_MS = 7 * 24 * 60 * 60 * 1000;
const RENEWED_ELSEWHERE_MS = 2_000;

/** Estado del proveedor → estado de pago de Voyya. */
export function mapProviderStatus(status: string): PaymentStatus {
  switch (status) {
    case "approved":
      return PaymentStatus.APPROVED;
    case "rejected":
      return PaymentStatus.REJECTED;
    case "cancelled":
      return PaymentStatus.CANCELLED;
    case "refunded":
      return PaymentStatus.REFUNDED;
    case "charged_back":
      return PaymentStatus.CHARGEBACK;
    default:
      // pending, in_process, authorized, in_mediation…
      return PaymentStatus.PENDING;
  }
}

const toPesos = (minor: number) => Math.round(minor) / 100;
const toMinor = (pesos: number) => Math.round(pesos * 100);

/** Estados de un intento que nunca llegó a cobrarse. */
const NOT_CHARGED: PaymentStatus[] = [PaymentStatus.PENDING, PaymentStatus.REJECTED, PaymentStatus.CANCELLED];

/** Sin rastro en Mercado Pago pasado este tiempo, un intento sin respuesta se da por no cobrado. */
const UNANSWERED_TTL_MS = 5 * 60 * 1000;

/** Motivo de la devolución de un segundo pago del mismo pedido: no toca el pago que sí vale. */
const DUPLICATE_REASON = "Pago duplicado";
const LATE_REASON = "El pago se aprobó con el pedido ya cerrado";

/** Comisión del pedido (snapshot, ADR 0012) + tarifa de servicio (ADR 0049): las retiene el split. Siempre menor al total. */
const splitFee = (order: OrderClaimSummary) =>
  Math.max(0, Math.min((order.commission?.amountMinor ?? 0) + order.serviceFeeMinor, order.totalMinor - 1));

/** Deja afuera los pagos que se devuelven por duplicados. */
const notDuplicate = (db: DbOrTx) =>
  notExists(
    db
      .select({ id: refunds.id })
      .from(refunds)
      .where(and(eq(refunds.paymentId, payments.id), eq(refunds.reason, DUPLICATE_REASON))),
  );

// ---------------------------------------------------------------------------
// Conexión del comercio (OAuth)
// ---------------------------------------------------------------------------

/** Solo el dueño conecta la cuenta. Devuelve la URL de autorización de Mercado Pago. */
export async function startConnection(db: Db, ctx: PaymentsContext, merchantId: string, userId: string, now = new Date()) {
  await getMerchantAccess(db, merchantId, userId, { owner: true });
  const state = randomBytes(32).toString("base64url");
  await db.insert(mpOauthStates).values({ state, merchantId, userId, expiresAt: new Date(now.getTime() + OAUTH_STATE_TTL_MS) });
  return { url: ctx.gateway.authorizationUrl(state) };
}

/**
 * Callback del OAuth: consume el `state` una sola vez (dentro de una transacción con lock),
 * canjea el código y guarda los tokens cifrados. Devuelve el comercio para volver al panel.
 */
export async function completeConnection(
  db: Db,
  ctx: PaymentsContext,
  input: { state?: string | undefined; code?: string | undefined; error?: string | undefined },
  now = new Date(),
): Promise<{ merchantId: string | null; ok: boolean; reason?: string }> {
  if (!input.state) return { merchantId: null, ok: false, reason: "missing_state" };
  const claimed = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(mpOauthStates).where(eq(mpOauthStates.state, input.state!)).for("update");
    if (!row || row.usedAt || row.expiresAt.getTime() < now.getTime()) return null;
    await tx.update(mpOauthStates).set({ usedAt: now }).where(eq(mpOauthStates.id, row.id));
    return row;
  });
  if (!claimed) return { merchantId: null, ok: false, reason: "invalid_state" };
  if (input.error || !input.code) return { merchantId: claimed.merchantId, ok: false, reason: input.error ?? "missing_code" };

  let tokens;
  try {
    tokens = await ctx.gateway.exchangeCode(input.code);
  } catch {
    return { merchantId: claimed.merchantId, ok: false, reason: "exchange_failed" };
  }
  await db.transaction(async (tx) => {
    const values = {
      merchantId: claimed.merchantId,
      mpUserId: tokens.userId,
      accessTokenEnc: ctx.box.seal(tokens.accessToken),
      refreshTokenEnc: ctx.box.seal(tokens.refreshToken),
      expiresAt: new Date(now.getTime() + tokens.expiresInSeconds * 1000),
      liveMode: tokens.liveMode,
      scope: tokens.scope,
      status: "CONNECTED" as const,
      connectedBy: claimed.userId,
      lastError: null,
    };
    await tx.insert(merchantMpAccounts).values(values).onConflictDoUpdate({ target: merchantMpAccounts.merchantId, set: values });
    await setAcceptsMercadoPago(tx, claimed.merchantId, true);
    await recordAudit(tx, { userId: claimed.userId, requestId: "mp-oauth" }, {
      action: "merchant.mercadopago_connect",
      entityType: "merchant",
      entityId: claimed.merchantId,
      after: { mpUserId: tokens.userId, liveMode: tokens.liveMode },
    });
  });
  return { merchantId: claimed.merchantId, ok: true };
}

export interface MpConnectionDto {
  connected: boolean;
  status: "CONNECTED" | "NEEDS_REAUTH" | null;
  mpUserId: string | null;
  liveMode: boolean | null;
  connectedAt: string | null;
}

export async function getConnection(db: Db, merchantId: string, userId: string): Promise<MpConnectionDto> {
  await getMerchantAccess(db, merchantId, userId);
  const [row] = await db.select().from(merchantMpAccounts).where(eq(merchantMpAccounts.merchantId, merchantId));
  return {
    connected: row?.status === "CONNECTED",
    status: row?.status ?? null,
    mpUserId: row?.mpUserId ?? null,
    liveMode: row?.liveMode ?? null,
    connectedAt: row?.createdAt.toISOString() ?? null,
  };
}

/** Desconectar: se borran los tokens y deja de ofrecerse la tarjeta. Los pagos hechos siguen. */
export async function disconnect(db: Db, merchantId: string, actor: Actor): Promise<MpConnectionDto> {
  await getMerchantAccess(db, merchantId, actor.userId, { owner: true });
  await db.transaction(async (tx) => {
    await tx.delete(merchantMpAccounts).where(eq(merchantMpAccounts.merchantId, merchantId));
    await setAcceptsMercadoPago(tx, merchantId, false);
    await recordAudit(tx, actor, { action: "merchant.mercadopago_disconnect", entityType: "merchant", entityId: merchantId });
  });
  return getConnection(db, merchantId, actor.userId);
}

/**
 * Token vigente del comercio. Si vence pronto se renueva y se guardan los DOS tokens nuevos
 * (la renovación puede rotar el refresh token). Si el comercio quitó el permiso, la conexión queda
 * para reautorizar; si Mercado Pago falla, se sigue con el token vigente y se reintenta en el
 * próximo uso. Nunca se usa el token de Voyya en su lugar.
 */
async function sellerToken(db: Db, ctx: PaymentsContext, merchantId: string, now = new Date()): Promise<{ token: string; account: MerchantMpAccountRow }> {
  const [account] = await db.select().from(merchantMpAccounts).where(eq(merchantMpAccounts.merchantId, merchantId));
  if (!account || account.status !== "CONNECTED") {
    throw conflict("El comercio no tiene Mercado Pago conectado", { reason: "MP_NOT_CONNECTED" });
  }
  if (account.expiresAt.getTime() - now.getTime() > REFRESH_MARGIN_MS) {
    return { token: ctx.box.open(account.accessTokenEnc), account };
  }
  try {
    const tokens = await ctx.gateway.refresh(ctx.box.open(account.refreshTokenEnc));
    const [updated] = await db
      .update(merchantMpAccounts)
      .set({
        accessTokenEnc: ctx.box.seal(tokens.accessToken),
        refreshTokenEnc: ctx.box.seal(tokens.refreshToken),
        expiresAt: new Date(now.getTime() + tokens.expiresInSeconds * 1000),
        lastError: null,
      })
      .where(and(eq(merchantMpAccounts.id, account.id), eq(merchantMpAccounts.refreshTokenEnc, account.refreshTokenEnc)))
      .returning();
    if (!updated) return sellerToken(db, ctx, merchantId, now); // otra instancia lo renovó primero
    return { token: tokens.accessToken, account: updated };
  } catch (err) {
    const lastError = err instanceof Error ? err.message.slice(0, 300) : "refresh";
    if (!isPermissionRevoked(err)) {
      await db.update(merchantMpAccounts).set({ lastError }).where(eq(merchantMpAccounts.id, account.id));
      if (account.expiresAt.getTime() > now.getTime()) return { token: ctx.box.open(account.accessTokenEnc), account };
      throw conflict("Mercado Pago no responde. Probá de nuevo en unos minutos.", { reason: "MP_UNAVAILABLE" });
    }
    // El permiso se renueva una sola vez: si dos lo piden juntos, Mercado Pago rechaza al segundo aunque
    // el comercio siga conectado. Se espera a que el primero lo guarde y solo se desconecta si nadie lo renovó.
    await sleep(RENEWED_ELSEWHERE_MS);
    const [revoked] = await db
      .update(merchantMpAccounts)
      .set({ status: "NEEDS_REAUTH", lastError })
      .where(and(eq(merchantMpAccounts.id, account.id), eq(merchantMpAccounts.refreshTokenEnc, account.refreshTokenEnc)))
      .returning({ id: merchantMpAccounts.id });
    if (!revoked) return sellerToken(db, ctx, merchantId, now);
    await setAcceptsMercadoPago(db, merchantId, false);
    throw conflict("La conexión del comercio con Mercado Pago venció: tiene que volver a conectarla", { reason: "MP_NEEDS_REAUTH" });
  }
}

/**
 * Solo un 400 por el permiso (`invalid_grant`) obliga al comercio a reconectarse. Un corte, un límite
 * de pedidos o credenciales mal cargadas de Voyya no son culpa suya: no se lo desconecta.
 */
const isPermissionRevoked = (err: unknown) => err instanceof GatewayError && err.status === 400 && !/invalid[_ ]client/i.test(err.message);

/** Renueva los permisos por vencer, también de los comercios que hace rato no venden con tarjeta. */
export async function renewSellerTokens(db: Db, ctx: PaymentsContext, now = new Date()): Promise<number> {
  const due = await db
    .select({ merchantId: merchantMpAccounts.merchantId, expiresAt: merchantMpAccounts.expiresAt })
    .from(merchantMpAccounts)
    .where(and(eq(merchantMpAccounts.status, "CONNECTED"), lte(merchantMpAccounts.expiresAt, new Date(now.getTime() + REFRESH_MARGIN_MS))));
  let renewed = 0;
  for (const { merchantId, expiresAt } of due) {
    const result = await sellerToken(db, ctx, merchantId, now).catch(() => null); // queda en `last_error`
    if (result && result.account.expiresAt.getTime() > expiresAt.getTime()) renewed++;
  }
  return renewed;
}

// ---------------------------------------------------------------------------
// Cobro (cliente, con el token de seguimiento)
// ---------------------------------------------------------------------------

export interface CardPaymentInput {
  token: string;
  paymentMethodId: string;
  issuerId?: string | null | undefined;
  payer: { email: string; identification: { type: string; number: string } };
}

/** Crea una preferencia segura de Wallet para habilitar pagos con saldo de Mercado Pago. */
/** La clave del intento la elige el cliente: con la de otro pedido no puede ver cómo salió ese pago. */
function assertAttemptOfOrder(row: PaymentRow, orderId: string) {
  if (row.orderId !== orderId) throw conflict("Esa clave ya se usó en otro pago", { reason: "PAYMENT_MISMATCH" });
}

export async function createWalletPreference(
  db: Db,
  ctx: PaymentsContext,
  orderId: string,
  trackingToken: string | undefined,
  secret: string,
  idempotencyKey: string,
): Promise<{ preferenceId: string }> {
  const order = await getOrderClaimSummaryForCustomer(db, orderId, trackingToken, secret);
  if (order.paymentMethod !== PaymentMethod.MERCADO_PAGO) throw conflict("Este pedido no se paga con Mercado Pago", { reason: "NOT_MP_ORDER" });
  if (order.status !== OrderStatus.PENDING_PAYMENT) throw conflict("Este pedido ya no está esperando el pago", { reason: "NOT_PAYABLE", status: order.status });

  const paymentKey = `wallet:${idempotencyKey}`;
  const [sameAttempt] = await db.select().from(payments).where(eq(payments.idempotencyKey, paymentKey));
  if (sameAttempt) {
    assertAttemptOfOrder(sameAttempt, orderId);
    if (sameAttempt.providerPreferenceId && sameAttempt.status === PaymentStatus.PENDING) return { preferenceId: sameAttempt.providerPreferenceId };
    throw conflict("Este intento de pago ya terminó. Volvé a iniciar el pago.", { reason: "PAYMENT_FAILED" });
  }

  const fee = splitFee(order);
  const opened = await db.transaction(async (tx) => {
    await lockOrder(tx, orderId);
    await assertAwaitingPayment(tx, orderId);
    const [inFlight] = await inFlightPayments(tx, orderId);
    if (inFlight) {
      if (inFlight.providerPreferenceId && inFlight.status === PaymentStatus.PENDING) return { row: inFlight, preferenceId: inFlight.providerPreferenceId };
      throw conflict("Ya hay un pago en curso o aprobado para este pedido", { reason: "PAYMENT_IN_PROGRESS" });
    }
    const [created] = await tx
      .insert(payments)
      .values({ orderId, merchantId: order.merchantId, status: PaymentStatus.PENDING, amountMinor: order.totalMinor, applicationFeeMinor: fee, idempotencyKey: paymentKey })
      .returning();
    return { row: created!, preferenceId: null };
  });
  if (opened.preferenceId !== null) return { preferenceId: opened.preferenceId };
  const { row } = opened;
  try {
    const { token: sellerAccess } = await sellerToken(db, ctx, order.merchantId);
    const returnBase = ctx.notificationUrl?.replace(/\/v1\/webhooks\/mercadopago$/, "") ?? null;
    const preference = await ctx.gateway.createWalletPreference(
      sellerAccess,
      {
        transactionAmount: toPesos(order.totalMinor),
        marketplaceFee: toPesos(fee),
        externalReference: orderId,
        description: `Pedido ${order.code} en Voyya`,
        notificationUrl: ctx.notificationUrl,
        returnUrl: returnBase ? `${returnBase}/pay/${encodeURIComponent(orderId)}?attempt_id=${encodeURIComponent(row.id)}` : null,
      },
      idempotencyKey,
    );
    await db.update(payments).set({ providerPreferenceId: preference.id }).where(eq(payments.id, row.id));
    return { preferenceId: preference.id };
  } catch (err) {
    const message = err instanceof GatewayError ? err.message : "Error de conexión con Mercado Pago";
    await db.update(payments).set({ status: PaymentStatus.REJECTED, providerStatus: "preference_error", providerStatusDetail: message.slice(0, 200) }).where(eq(payments.id, row.id));
    throw conflict("No pudimos iniciar el pago con saldo de Mercado Pago. Probá de nuevo.", { reason: "PAYMENT_FAILED" });
  }
}

/** El UUID del intento es un vínculo de retorno aleatorio; no expone datos del cliente ni del pedido. */
export async function completeWalletPaymentByAttempt(db: Db, ctx: PaymentsContext, attemptId: string, paymentId: string): Promise<PaymentResultDto> {
  const [row] = await db.select().from(payments).where(eq(payments.id, attemptId));
  if (!row?.providerPreferenceId) throw conflict("No encontramos el intento de pago", { reason: "PAYMENT_NOT_FOUND" });
  const [known] = await db.select().from(payments).where(eq(payments.providerPaymentId, paymentId));
  if (known) {
    if (known.orderId !== row.orderId) throw conflict("El pago no corresponde a este intento", { reason: "PAYMENT_MISMATCH" });
    return syncPayment(db, ctx, known);
  }
  const { token } = await sellerToken(db, ctx, row.merchantId);
  const provider = await ctx.gateway.getPayment(token, paymentId);
  if (provider.externalReference !== row.orderId) {
    throw conflict("Mercado Pago devolvió un pago que no coincide con el pedido", { reason: "PAYMENT_MISMATCH" });
  }
  return recordProviderPayment(db, ctx, row.orderId, provider);
}

export interface PaymentResultDto {
  status: PaymentStatus;
  providerStatus: string | null;
  statusDetail: string | null;
  orderStatus: OrderStatus;
}

/**
 * Cobra un pedido con tarjeta. Monto, comisión y comercio salen del pedido (snapshot del
 * servidor). `idempotencyKey` lo genera la pantalla de pago por intento: un doble toque o un
 * reintento de red con la misma clave no cobra dos veces.
 */
export async function payOrder(
  db: Db,
  ctx: PaymentsContext,
  orderId: string,
  trackingToken: string | undefined,
  secret: string,
  input: CardPaymentInput,
  idempotencyKey: string,
): Promise<PaymentResultDto> {
  const order = await getOrderClaimSummaryForCustomer(db, orderId, trackingToken, secret);
  const [existing] = await db.select().from(payments).where(eq(payments.idempotencyKey, idempotencyKey));
  if (existing) {
    assertAttemptOfOrder(existing, orderId);
    return resultOf(db, existing);
  }

  if (order.paymentMethod !== PaymentMethod.MERCADO_PAGO) throw conflict("Este pedido no se paga con tarjeta", { reason: "NOT_CARD_ORDER" });
  if (order.status !== OrderStatus.PENDING_PAYMENT) {
    throw conflict("Este pedido ya no está esperando el pago", { reason: "NOT_PAYABLE", status: order.status });
  }
  const [unanswered] = await db.select().from(payments).where(and(eq(payments.orderId, orderId), eq(payments.status, PaymentStatus.PENDING)));
  if (unanswered && isUnanswered(unanswered)) {
    // Un intento anterior quedó sin respuesta: primero se averigua si cobró.
    const result = await resolveUnanswered(db, ctx, unanswered);
    if (result.status === PaymentStatus.APPROVED) return result;
  }

  const fee = splitFee(order);
  const { token: sellerAccess } = await sellerToken(db, ctx, order.merchantId);

  // Con el pedido bloqueado: dos intentos a la vez no pueden abrir dos cobros.
  const opened = await db.transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const [replayed] = await tx.select().from(payments).where(eq(payments.idempotencyKey, idempotencyKey));
    if (replayed) {
      assertAttemptOfOrder(replayed, orderId);
      return { row: replayed, replayed: true };
    }
    await assertAwaitingPayment(tx, orderId);
    const [inFlight] = await inFlightPayments(tx, orderId);
    if (inFlight?.providerPreferenceId && !inFlight.providerPaymentId && inFlight.status === PaymentStatus.PENDING) {
      // El comprador eligió tarjeta en el Brick; esa preferencia de Wallet todavía no inició un cobro.
      // Si la paga igual más tarde, ese pago se devuelve (recordProviderPayment).
      await tx.update(payments).set({ status: PaymentStatus.REJECTED, providerStatus: "wallet_not_selected" }).where(eq(payments.id, inFlight.id));
    } else if (inFlight) {
      throw conflict("Ya hay un pago en curso o aprobado para este pedido", { reason: "PAYMENT_IN_PROGRESS" });
    }
    const [created] = await tx
      .insert(payments)
      .values({
        orderId,
        merchantId: order.merchantId,
        status: PaymentStatus.PENDING,
        amountMinor: order.totalMinor,
        applicationFeeMinor: fee,
        idempotencyKey,
      })
      .returning();
    return { row: created!, replayed: false };
  });
  if (opened.replayed) return resultOf(db, opened.row);
  const { row } = opened;

  let provider: ProviderPayment;
  try {
    provider = await ctx.gateway.createPayment(
      sellerAccess,
      {
        transactionAmount: toPesos(order.totalMinor),
        applicationFee: toPesos(fee),
        token: input.token,
        paymentMethodId: input.paymentMethodId,
        issuerId: input.issuerId ?? null,
        installments: 1,
        payer: input.payer,
        description: `Pedido ${order.code} en Voyya`,
        externalReference: orderId,
        notificationUrl: ctx.notificationUrl,
      },
      idempotencyKey,
    );
  } catch (err) {
    const message = err instanceof GatewayError ? err.message : "Error de conexión con Mercado Pago";
    if (!(err instanceof GatewayError && err.permanent)) {
      // Sin respuesta clara (timeout, 5xx): pudo haber cobrado. Queda en revisión hasta saberlo.
      const [unclear] = await db
        .update(payments)
        .set({ providerStatus: "unanswered", providerStatusDetail: message.slice(0, 200) })
        .where(and(eq(payments.id, row.id), eq(payments.status, PaymentStatus.PENDING), isNull(payments.providerPaymentId)))
        .returning();
      if (unclear) return resolveUnanswered(db, ctx, unclear);
      const [settled] = await db.select().from(payments).where(eq(payments.id, row.id)); // el aviso llegó antes
      return resultOf(db, settled!);
    }
    await db
      .update(payments)
      .set({ status: PaymentStatus.REJECTED, providerStatus: "error", providerStatusDetail: message.slice(0, 200) })
      .where(eq(payments.id, row.id));
    throw conflict("No pudimos procesar el pago. Revisá los datos de la tarjeta o probá con otra.", { reason: "PAYMENT_FAILED" });
  }
  return applyProviderPayment(db, ctx, row, provider);
}

const inFlightPayments = (tx: Tx, orderId: string) =>
  tx
    .select()
    .from(payments)
    .where(and(eq(payments.orderId, orderId), inArray(payments.status, [PaymentStatus.APPROVED, PaymentStatus.PENDING])));

/** Se vuelve a mirar con el pedido bloqueado: pudo pagarse o vencer mientras tanto. */
async function assertAwaitingPayment(tx: Tx, orderId: string): Promise<void> {
  const { status } = await getOrderClaimSummary(tx, orderId);
  if (status !== OrderStatus.PENDING_PAYMENT) throw conflict("Este pedido ya no está esperando el pago", { reason: "NOT_PAYABLE", status });
}

/** Aplica el estado del proveedor al intento y, si se aprobó, al pedido. Idempotente. */
async function applyProviderPayment(db: Db, ctx: PaymentsContext, row: PaymentRow, provider: ProviderPayment): Promise<PaymentResultDto> {
  await db.transaction(async (tx) => {
    await lockOrder(tx, row.orderId);
    await applyLocked(tx, ctx, row.id, provider);
  });
  const [fresh] = await db.select().from(payments).where(eq(payments.id, row.id));
  return resultOf(db, fresh!);
}

/** Con el pedido ya bloqueado. Un pago aprobado que el pedido no necesita se devuelve. */
async function applyLocked(tx: Tx, ctx: PaymentsContext, paymentRowId: string, provider: ProviderPayment): Promise<void> {
  const [row] = await tx.select().from(payments).where(eq(payments.id, paymentRowId)).for("update");
  if (!row) return;
  const charged = !NOT_CHARGED.includes(row.status);
  let status = mapProviderStatus(provider.status);
  // Con una devolución parcial Mercado Pago sigue diciendo «approved»: un pago ya cobrado solo pasa
  // a devuelto o contracargo.
  if (charged && status !== PaymentStatus.REFUNDED && status !== PaymentStatus.CHARGEBACK) status = row.status;
  await tx
    .update(payments)
    .set({ providerPaymentId: provider.id, status, providerStatus: provider.status, providerStatusDetail: provider.statusDetail })
    .where(eq(payments.id, row.id));
  if (charged || status !== PaymentStatus.APPROVED) return;
  const paid = await markOrderPaid(tx, row.orderId, { ...(ctx.acceptTimeoutMs !== undefined && { acceptTimeoutMs: ctx.acceptTimeoutMs }) });
  if (!paid) await refundUnneeded(tx, row);
}

/** El pago se aprobó pero el pedido ya estaba pagado (duplicado) o cerrado (tardío): se devuelve entero. */
async function refundUnneeded(tx: Tx, row: PaymentRow): Promise<void> {
  const others = await tx.select({ status: payments.status }).from(payments).where(and(eq(payments.orderId, row.orderId), ne(payments.id, row.id)));
  const duplicate = others.some((p) => !NOT_CHARGED.includes(p.status));
  await tx.insert(refunds).values({
    paymentId: row.id,
    orderId: row.orderId,
    amountMinor: null,
    reason: duplicate ? DUPLICATE_REASON : LATE_REASON,
    idempotencyKey: newRefundKey(),
  });
  if (!duplicate) await setOrderPaymentStatus(tx, row.orderId, PaymentStatus.REFUND_PENDING);
}

/**
 * Registra un pago que informó Mercado Pago para un pedido: en su intento si se conoce, en el que
 * estaba esperando respuesta o, si no hay ninguno, en uno nuevo. Ningún cobro queda sin registrar.
 */
async function recordProviderPayment(db: Db, ctx: PaymentsContext, orderId: string, provider: ProviderPayment): Promise<PaymentResultDto> {
  const order = await getOrderClaimSummary(db, orderId);
  if (order.paymentMethod !== PaymentMethod.MERCADO_PAGO || toMinor(provider.transactionAmount) !== order.totalMinor) {
    throw conflict("Mercado Pago devolvió un pago que no coincide con el pedido", { reason: "PAYMENT_MISMATCH" });
  }
  const rowId = await db.transaction(async (tx) => {
    await lockOrder(tx, orderId);
    let [row] = await tx.select().from(payments).where(eq(payments.providerPaymentId, provider.id));
    row ??= (
      await tx
        .select()
        .from(payments)
        .where(and(eq(payments.orderId, orderId), eq(payments.status, PaymentStatus.PENDING), isNull(payments.providerPaymentId)))
        .orderBy(desc(payments.createdAt))
        .limit(1)
    )[0];
    row ??= (
      await tx
        .insert(payments)
        .values({
          orderId,
          merchantId: order.merchantId,
          status: PaymentStatus.PENDING,
          amountMinor: order.totalMinor,
          applicationFeeMinor: splitFee(order),
          idempotencyKey: `provider:${provider.id}`,
        })
        .returning()
    )[0];
    await applyLocked(tx, ctx, row!.id, provider);
    return row!.id;
  });
  const [fresh] = await db.select().from(payments).where(eq(payments.id, rowId));
  return resultOf(db, fresh!);
}

/** Intento que se mandó a cobrar y del que no se sabe el resultado. */
const isUnanswered = (row: PaymentRow) => row.status === PaymentStatus.PENDING && !row.providerPaymentId && !row.providerPreferenceId;

/** Busca en Mercado Pago si un intento sin respuesta llegó a cobrar. Si no aparece, a los minutos se descarta. */
async function resolveUnanswered(db: Db, ctx: PaymentsContext, row: PaymentRow, now = new Date()): Promise<PaymentResultDto> {
  let found: ProviderPayment[];
  try {
    const { token } = await sellerToken(db, ctx, row.merchantId, now);
    found = (await ctx.gateway.searchPayments(token, row.orderId)).filter((p) => p.externalReference === row.orderId);
  } catch {
    return resultOf(db, row); // sigue en revisión
  }
  if (found.length) {
    const known = await db.select({ id: payments.providerPaymentId }).from(payments).where(inArray(payments.providerPaymentId, found.map((p) => p.id)));
    found = found.filter((p) => !known.some((k) => k.id === p.id));
  }
  const match = found.find((p) => mapProviderStatus(p.status) === PaymentStatus.APPROVED) ?? found[0];
  if (match) return recordProviderPayment(db, ctx, row.orderId, match);
  if (now.getTime() - row.createdAt.getTime() >= UNANSWERED_TTL_MS) {
    await db
      .update(payments)
      .set({ status: PaymentStatus.REJECTED })
      .where(and(eq(payments.id, row.id), eq(payments.status, PaymentStatus.PENDING), isNull(payments.providerPaymentId)));
  }
  const [fresh] = await db.select().from(payments).where(eq(payments.id, row.id));
  return resultOf(db, fresh!);
}

async function resultOf(db: DbOrTx, row: PaymentRow): Promise<PaymentResultDto> {
  const order = await getOrderClaimSummary(db, row.orderId);
  return { status: row.status, providerStatus: row.providerStatus, statusDetail: row.providerStatusDetail, orderStatus: order.status };
}

/**
 * Estado del pago del pedido para la pantalla de seguimiento. Si el último intento sigue en curso,
 * se consulta al proveedor (los pagos de prueba no mandan webhooks).
 */
export async function getOrderPayment(
  db: Db,
  ctx: PaymentsContext,
  orderId: string,
  trackingToken: string | undefined,
  secret: string,
): Promise<PaymentResultDto | null> {
  await getOrderClaimSummaryForCustomer(db, orderId, trackingToken, secret);
  const [last] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.orderId, orderId), notDuplicate(db)))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  if (!last) return null;
  if (isUnanswered(last)) return resolveUnanswered(db, ctx, last);
  if (last.status === PaymentStatus.PENDING && last.providerPaymentId) return syncPayment(db, ctx, last);
  return resultOf(db, last);
}

async function refreshPayment(db: Db, ctx: PaymentsContext, row: PaymentRow): Promise<PaymentResultDto> {
  const { token } = await sellerToken(db, ctx, row.merchantId);
  return applyProviderPayment(db, ctx, row, await ctx.gateway.getPayment(token, row.providerPaymentId!));
}

/** Para las pantallas: si Mercado Pago no contesta, vale lo último que se sabe. */
async function syncPayment(db: Db, ctx: PaymentsContext, row: PaymentRow): Promise<PaymentResultDto> {
  return refreshPayment(db, ctx, row).catch(() => resultOf(db, row));
}

// ---------------------------------------------------------------------------
// Pagos que nadie avisó
// ---------------------------------------------------------------------------

/** Mientras el pedido espera el pago se pregunta cada minuto; ya cerrado, cada 15 y durante un día. */
const CHECK_WAITING_MS = 60_000;
const CHECK_CLOSED_MS = 15 * 60_000;
const CHECK_UNTIL_MS = 24 * 60 * 60 * 1000;

/**
 * Busca en Mercado Pago los pedidos con un pago empezado y sin confirmar: el aviso pudo perderse y
 * el cliente, cerrar la app. Un pago aprobado confirma el pedido o, si ya cerró, se devuelve.
 * Devuelve cuántos pedidos revisó.
 */
export async function reconcilePayments(
  db: Db,
  ctx: PaymentsContext,
  now = new Date(),
  onError: (err: unknown, orderId: string) => void = () => {},
  batch = 20,
): Promise<number> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  // Contra un max(...) la fecha no se convierte sola y postgres.js la rechaza.
  const limit = (ms: number) => sql.param(ago(ms), payments.checkedAt);
  const lastCheck = max(payments.checkedAt);
  const due = await db
    .select({ orderId: payments.orderId, merchantId: payments.merchantId })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(
      and(
        inArray(payments.status, NOT_CHARGED),
        inArray(orders.status, [OrderStatus.PENDING_PAYMENT, OrderStatus.EXPIRED, OrderStatus.CANCELLED]),
        gte(payments.createdAt, ago(CHECK_UNTIL_MS)),
      ),
    )
    .groupBy(payments.orderId, payments.merchantId, orders.status)
    .having(
      and(
        lte(max(payments.createdAt), limit(CHECK_WAITING_MS)),
        or(
          isNull(lastCheck),
          lte(lastCheck, limit(CHECK_CLOSED_MS)),
          and(eq(orders.status, OrderStatus.PENDING_PAYMENT), lte(lastCheck, limit(CHECK_WAITING_MS))),
        ),
      ),
    )
    .orderBy(sql`${lastCheck} ASC NULLS FIRST`)
    .limit(batch);

  for (const { orderId, merchantId } of due) {
    // Antes de preguntar: si Mercado Pago no contesta, este pedido no frena a los demás.
    await db.update(payments).set({ checkedAt: now }).where(eq(payments.orderId, orderId));
    try {
      const { token } = await sellerToken(db, ctx, merchantId, now);
      const found = (await ctx.gateway.searchPayments(token, orderId)).filter((p) => p.externalReference === orderId);
      for (const provider of found.reverse()) await recordProviderPayment(db, ctx, orderId, provider);
    } catch (err) {
      onError(err, orderId); // se vuelve a preguntar en la próxima vuelta
    }
  }
  return due.length;
}

// ---------------------------------------------------------------------------
// Webhook (firmado; la firma se valida en la ruta)
// ---------------------------------------------------------------------------

/**
 * Aviso de Mercado Pago ya validado. Se registra (deduplicado por `x-request-id`) y se vuelve a
 * consultar el pago al proveedor: el contenido del aviso nunca se toma como verdad.
 * Si la consulta falla por algo pasajero, lanza: la ruta responde 500, Mercado Pago lo reenvía y
 * ese reenvío se vuelve a procesar.
 */
export async function handleWebhook(
  db: Db,
  ctx: PaymentsContext,
  n: { requestId: string; topic: string; dataId: string; mpUserId: string | null },
): Promise<void> {
  const saved = await db
    .insert(mpWebhookEvents)
    .values({ requestId: n.requestId, topic: n.topic, dataId: n.dataId, mpUserId: n.mpUserId })
    .onConflictDoNothing({ target: mpWebhookEvents.requestId })
    .returning({ id: mpWebhookEvents.id });
  if (saved.length === 0) {
    const [previous] = await db.select().from(mpWebhookEvents).where(eq(mpWebhookEvents.requestId, n.requestId));
    if (previous?.processedAt) return; // ya procesado
  }
  const finish = (processedAt: Date | null, error: string | null) =>
    db.update(mpWebhookEvents).set({ processedAt, error }).where(eq(mpWebhookEvents.requestId, n.requestId));
  try {
    await finish(new Date(), n.topic === "payment" ? await processPaymentNotice(db, ctx, n) : null);
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : "No se pudo consultar el pago";
    // Un error definitivo no se arregla reenviando el aviso: queda a la vista del admin.
    if (isFinalError(err)) return void (await finish(new Date(), message));
    await finish(null, message);
    throw err;
  }
}

const isFinalError = (err: unknown) =>
  (err instanceof GatewayError && err.permanent) ||
  (err instanceof AppError && err.statusCode === 404) ||
  (err as { details?: { reason?: string } }).details?.reason === "PAYMENT_MISMATCH";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Devuelve el error para el admin, o null si se aplicó. */
async function processPaymentNotice(db: Db, ctx: PaymentsContext, n: { dataId: string; mpUserId: string | null }): Promise<string | null> {
  const [row] = await db.select().from(payments).where(eq(payments.providerPaymentId, n.dataId));
  if (row) {
    await refreshPayment(db, ctx, row);
    return null;
  }
  const accounts = n.mpUserId ? await db.select().from(merchantMpAccounts).where(eq(merchantMpAccounts.mpUserId, n.mpUserId)) : [];
  // Un pago que no es de un comercio puede ser un comercio pagándole a Voyya (ADR 0068).
  if (!accounts[0]) return ctx.platformAccessToken ? handlePlatformPayment(db, ctx, n.dataId) : "Pago desconocido";
  const { token } = await sellerToken(db, ctx, accounts[0].merchantId);
  const provider = await ctx.gateway.getPayment(token, n.dataId);
  const orderId = provider.externalReference;
  if (!orderId || !UUID.test(orderId)) return "El pago no tiene una referencia de pedido válida";
  const order = await getOrderClaimSummary(db, orderId);
  // La misma cuenta de Mercado Pago puede estar conectada a más de un comercio.
  if (!accounts.some((a) => a.merchantId === order.merchantId)) return "El pago no corresponde a un pedido de este comercio";
  await recordProviderPayment(db, ctx, orderId, provider);
  return null;
}

// ---------------------------------------------------------------------------
// Reembolsos (SPEC §8.2)
// ---------------------------------------------------------------------------

export interface RefundSettledEvent {
  refundId: string;
  orderId: string;
  claimId: string | null;
  ok: boolean;
  amountMinor: number;
  error: string | null;
}
export type RefundSettledListener = (tx: Tx, event: RefundSettledEvent) => Promise<void>;
const refundListeners = new Set<RefundSettledListener>();

/** Reclamos se suscribe para resolverse cuando el proveedor confirma (lo conecta app.ts). */
export function onRefundSettled(listener: RefundSettledListener): void {
  refundListeners.add(listener);
}

const newRefundKey = () => `refund-${randomBytes(16).toString("hex")}`;

/**
 * Encola un reembolso del pago aprobado del pedido (null = total). En la transacción del hecho;
 * lo manda `processRefunds`. Nunca más que lo que queda por devolver.
 */
export async function requestRefund(
  tx: Tx,
  input: { orderId: string; amountMinor: number | null; reason: string; claimId?: string | null },
): Promise<string> {
  const [payment] = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.orderId, input.orderId),
        inArray(payments.status, [PaymentStatus.APPROVED, PaymentStatus.PARTIALLY_REFUNDED]),
        notDuplicate(tx), // ese ya se devuelve por su lado
      ),
    )
    .orderBy(desc(payments.createdAt))
    .limit(1)
    .for("update");
  if (!payment) throw conflict("El pedido no tiene un pago con tarjeta aprobado para devolver", { reason: "NO_APPROVED_PAYMENT" });
  const left = payment.amountMinor - payment.refundedMinor;
  if (input.amountMinor !== null && (input.amountMinor <= 0 || input.amountMinor > left)) {
    throw badRequest("El monto a devolver supera lo que queda del pago", { field: "amountMinor", leftMinor: left });
  }
  const [row] = await tx
    .insert(refunds)
    .values({
      paymentId: payment.id,
      orderId: input.orderId,
      claimId: input.claimId ?? null,
      amountMinor: input.amountMinor === left ? null : input.amountMinor,
      reason: input.reason,
      idempotencyKey: newRefundKey(),
    })
    .returning({ id: refunds.id });
  return row!.id;
}

export const MAX_REFUND_ATTEMPTS = 5;
const refundBackoffMs = (attempts: number) => Math.min(60_000 * 2 ** (attempts - 1), 30 * 60 * 1000);

/**
 * Manda los reembolsos pendientes. Errores permanentes del proveedor (p. ej. saldo insuficiente
 * del comercio) → FAILED y el pago queda en REFUND_BLOCKED: nunca un éxito falso (SPEC §8.2.6).
 * Errores transitorios → reintento con espera; tras el máximo, FAILED.
 */
export async function processRefunds(db: Db, ctx: PaymentsContext, now = new Date(), batch = 10): Promise<number> {
  const due: RefundRow[] = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(refunds)
      .where(and(eq(refunds.status, "PENDING"), lte(refunds.nextAttemptAt, now)))
      .orderBy(asc(refunds.nextAttemptAt))
      .limit(batch)
      .for("update", { skipLocked: true });
    if (rows.length) {
      await tx
        .update(refunds)
        .set({ nextAttemptAt: new Date(now.getTime() + 2 * 60 * 1000), attempts: sql`${refunds.attempts} + 1` })
        .where(inArray(refunds.id, rows.map((r) => r.id)));
    }
    return rows;
  });

  for (const r of due) {
    const [payment] = await db.select().from(payments).where(eq(payments.id, r.paymentId));
    const attempts = r.attempts + 1;
    let ok = false;
    let error: string | null = null;
    let providerRefundId: string | null = null;
    let permanent = false;
    try {
      const { token } = await sellerToken(db, ctx, payment!.merchantId, now);
      const res = await ctx.gateway.refund(token, payment!.providerPaymentId!, r.amountMinor === null ? null : toPesos(r.amountMinor), r.idempotencyKey);
      ok = res.status === "approved";
      providerRefundId = res.id;
      if (!ok) error = `Reembolso en estado ${res.status}`;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      permanent = (err instanceof GatewayError && err.permanent) || (err as { details?: { reason?: string } }).details?.reason === "MP_NEEDS_REAUTH";
    }

    if (!ok && !permanent && attempts < MAX_REFUND_ATTEMPTS) {
      await db
        .update(refunds)
        .set({ nextAttemptAt: new Date(now.getTime() + refundBackoffMs(attempts)), lastError: error?.slice(0, 300) })
        .where(eq(refunds.id, r.id));
      continue;
    }

    await db.transaction(async (tx) => {
      await lockOrder(tx, r.orderId);
      const [settled] = await tx
        .update(refunds)
        .set({ status: ok ? "APPROVED" : "FAILED", providerRefundId, lastError: ok ? null : error?.slice(0, 300) })
        .where(and(eq(refunds.id, r.id), eq(refunds.status, "PENDING")))
        .returning({ id: refunds.id });
      if (!settled) return; // lo cerró otra máquina
      // Se vuelve a leer con el pedido bloqueado: otra devolución del mismo pago pudo terminar mientras tanto.
      const [current] = await tx.select().from(payments).where(eq(payments.id, r.paymentId));
      const amount = r.amountMinor ?? current!.amountMinor - current!.refundedMinor;
      let orderPaymentStatus: PaymentStatus = PaymentStatus.REFUND_BLOCKED;
      if (ok) {
        const refunded = current!.refundedMinor + amount;
        const full = refunded >= current!.amountMinor;
        await tx
          .update(payments)
          .set({ refundedMinor: refunded, status: full ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED })
          .where(eq(payments.id, current!.id));
        orderPaymentStatus = full ? PaymentStatus.REFUNDED : PaymentStatus.PARTIALLY_REFUNDED;
      }
      // Devolver un duplicado no cambia el pago con el que se pagó el pedido.
      if (r.reason !== DUPLICATE_REASON) await setOrderPaymentStatus(tx, r.orderId, orderPaymentStatus);
      for (const listener of refundListeners) {
        await listener(tx, { refundId: r.id, orderId: r.orderId, claimId: r.claimId, ok, amountMinor: amount, error });
      }
    });
  }
  return due.length;
}

/** El pedido pagado no sigue (rechazo, cancelación, vencimiento): devolución total. */
export async function refundCancelledOrder(tx: Tx, event: { orderId: string; reason: string }): Promise<void> {
  await requestRefund(tx, { orderId: event.orderId, amountMinor: null, reason: event.reason }).catch((err: unknown) => {
    // Sin pago aprobado (p. ej. ya devuelto) no hay nada que devolver.
    if ((err as { details?: { reason?: string } }).details?.reason !== "NO_APPROVED_PAYMENT") throw err;
  });
}

export const getPublicConfig = (ctx: PaymentsContext | null) => ({ enabled: ctx !== null, publicKey: ctx?.publicKey ?? null });


