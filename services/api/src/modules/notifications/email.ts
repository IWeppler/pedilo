import { formatARSWhole } from "@pedilo/domain";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "../../db/client";
import { getUserSummaries } from "../identity/service";
import { type EmailContent, renderEmail } from "./email-layout";
import {
  type ClaimEmailData,
  EmailKind,
  emailOutbox,
  type EmailOutboxRow,
  type OrderEmailData,
  OutboxStatus,
} from "./schema";

export { renderEmail } from "./email-layout";

/**
 * Emails al cliente (ADR 0032): pedido aceptado, rechazado, cancelado o vencido, y novedades del
 * reclamo. Se encolan en la transacción del hecho con un snapshot de los datos; `processEmailOutbox`
 * arma el texto y los manda después, con reintentos. Los emails de la cuenta (confirmación, contraseña) los manda
 * Supabase Auth por su SMTP, no pasan por acá.
 */

// ---------------------------------------------------------------------------
// Envío (inyectable para tests)
// ---------------------------------------------------------------------------

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Mismo id en un reintento → el proveedor no lo manda dos veces. */
  idempotencyKey: string;
}

export type EmailResult = { ok: true; id: string | null } | { ok: false; permanent: boolean; error: string };

export interface EmailSender {
  send(message: EmailMessage): Promise<EmailResult>;
}

// ---------------------------------------------------------------------------
// Plantillas
// ---------------------------------------------------------------------------

export type OrderEmailKind = Exclude<EmailKind, "CLAIM_UPDATE">;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Email del cambio de estado de un pedido. */
export function orderEmail(kind: OrderEmailKind, o: OrderEmailData, orderUrl: string | null): EmailContent {
  const hi = `Hola ${firstName(o.customerName)}:`;
  const refundLine = o.refund ? "Como lo pagaste con tarjeta, te devolvemos el total por Mercado Pago. Puede tardar unos días en verse." : null;
  const byKind: Record<OrderEmailKind, { subject: string; title: string; lines: string[] }> = {
    ORDER_ACCEPTED: {
      subject: `${o.merchantName} aceptó tu pedido ${o.code}`,
      title: "Tu pedido está confirmado",
      lines: [
        hi,
        `${o.merchantName} aceptó tu pedido y ya lo está preparando.`,
        o.fulfillmentType === "PICKUP" ? "Te avisamos cuando esté listo para retirar." : "Te avisamos cuando salga para tu casa.",
      ],
    },
    ORDER_REJECTED: {
      subject: `${o.merchantName} no pudo tomar tu pedido ${o.code}`,
      title: "No pudieron tomar tu pedido",
      lines: [hi, `${o.merchantName} no pudo tomar tu pedido.`, ...(o.reason ? [`Motivo: ${o.reason}`] : [])],
    },
    ORDER_CANCELLED: {
      subject: `Tu pedido ${o.code} se canceló`,
      title: "Tu pedido se canceló",
      lines: [hi, `${o.merchantName} canceló tu pedido.`, ...(o.reason ? [`Motivo: ${o.reason}`] : [])],
    },
    ORDER_EXPIRED: {
      subject: `Tu pedido ${o.code} no se confirmó`,
      title: "Tu pedido no se confirmó",
      lines: [hi, `${o.merchantName} no respondió a tiempo, así que el pedido no sigue.${o.refund ? "" : " No se te cobra nada."}`],
    },
  };
  const t = byKind[kind];
  const lines = [...t.lines, ...(refundLine ? [refundLine] : [])];
  const content = renderEmail({
    preheader: lines[1] ?? t.title,
    title: t.title,
    paragraphs: lines,
    items: o.items.map((i) => `${i.quantity} × ${i.name}`),
    details: [
      ["Pedido", o.code],
      ["Comercio", o.merchantName],
      ["Entrega", o.fulfillmentType === "PICKUP" ? "Retiro en el local" : "Envío a domicilio"],
      ["Total", formatARSWhole(o.totalMinor)],
    ],
    action: orderUrl ? { label: "Ver mi pedido", url: orderUrl } : null,
  });
  return { ...content, subject: t.subject };
}

/** Email de una novedad del reclamo (mismo texto que el push). */
export function claimEmail(c: ClaimEmailData, orderUrl: string | null): EmailContent {
  const content = renderEmail({
    preheader: c.body,
    title: c.title,
    paragraphs: [c.body],
    details: [["Pedido", c.orderCode]],
    action: orderUrl ? { label: "Ver el reclamo", url: orderUrl } : null,
  });
  return { ...content, subject: `${c.title} · pedido ${c.orderCode}` };
}

// ---------------------------------------------------------------------------
// Encolar
// ---------------------------------------------------------------------------

/** Cambio de estado del pedido → email al cliente. Llamar dentro de la transacción del hecho. */
export async function enqueueOrderEmail(tx: DbOrTx, e: { kind: OrderEmailKind; userId: string; orderId: string; data: OrderEmailData }) {
  await tx.insert(emailOutbox).values(e);
}

/** Novedad del reclamo → email al cliente. Llamar dentro de la transacción del hecho. */
export async function enqueueClaimEmail(tx: DbOrTx, e: { userId: string; orderId: string; data: ClaimEmailData }) {
  await tx.insert(emailOutbox).values({ kind: EmailKind.CLAIM_UPDATE, ...e });
}

/** El email listo para mandar. `appUrl`: URL pública de la app del cliente, para el botón al pedido. */
export function renderOutboxEmail(row: Pick<EmailOutboxRow, "kind" | "orderId" | "data">, appUrl: string | null): EmailContent {
  const orderUrl = appUrl && row.orderId ? `${appUrl}/order/${row.orderId}` : null;
  return row.kind === EmailKind.CLAIM_UPDATE
    ? claimEmail(row.data as ClaimEmailData, orderUrl)
    : orderEmail(row.kind, row.data as OrderEmailData, orderUrl);
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

export const EMAIL_MAX_ATTEMPTS = 5;
const LEASE_MS = 2 * 60 * 1000;
const backoffMs = (attempts: number) => Math.min(60_000 * 2 ** (attempts - 1), 30 * 60 * 1000);

/**
 * Manda una tanda de emails pendientes. Seguro con varias instancias (SKIP LOCKED y "alquiler" de
 * la fila antes del HTTP). Sin proveedor configurado o sin email del usuario → SKIPPED. Error
 * transitorio → reintento con espera creciente; rechazo definitivo o MAX_ATTEMPTS → FAILED.
 */
export async function processEmailOutbox(
  db: Db,
  sender: EmailSender | null,
  opts: { appUrl: string | null } = { appUrl: null },
  now = new Date(),
  batchSize = 20,
): Promise<number> {
  const claimed: EmailOutboxRow[] = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.status, OutboxStatus.PENDING), lte(emailOutbox.nextAttemptAt, now)))
      .orderBy(asc(emailOutbox.nextAttemptAt))
      .limit(batchSize)
      .for("update", { skipLocked: true });
    if (rows.length) {
      await tx
        .update(emailOutbox)
        .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS), attempts: sql`${emailOutbox.attempts} + 1` })
        .where(inArray(emailOutbox.id, rows.map((r) => r.id)));
    }
    return rows;
  });
  if (claimed.length === 0) return 0;

  const users = await getUserSummaries(db, claimed.map((r) => r.userId));
  for (const row of claimed) {
    const attempts = row.attempts + 1;
    const to = users.get(row.userId)?.email;
    if (!sender) {
      await finish(db, row.id, { status: OutboxStatus.SKIPPED, lastError: "Email sin configurar (RESEND_API_KEY)" });
      continue;
    }
    if (!to) {
      await finish(db, row.id, { status: OutboxStatus.SKIPPED, lastError: "El usuario no tiene email" });
      continue;
    }
    const content = renderOutboxEmail(row, opts.appUrl);
    const result = await sender.send({ to, ...content, idempotencyKey: `email-${row.id}` });
    if (result.ok) {
      await finish(db, row.id, { status: OutboxStatus.SENT, sentAt: now, providerId: result.id, lastError: null });
    } else if (result.permanent || attempts >= EMAIL_MAX_ATTEMPTS) {
      await finish(db, row.id, { status: OutboxStatus.FAILED, lastError: result.error });
    } else {
      await db
        .update(emailOutbox)
        .set({ nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)), lastError: result.error })
        .where(eq(emailOutbox.id, row.id));
    }
  }
  return claimed.length;
}

async function finish(
  db: Db,
  id: string,
  values: { status: OutboxStatus; lastError?: string | null; sentAt?: Date | null; providerId?: string | null },
) {
  await db.update(emailOutbox).set(values).where(eq(emailOutbox.id, id));
}

/** Cuenta del cliente borrada: los emails que todavía no salieron ya no se mandan. */
export async function dropPendingCustomerEmails(tx: DbOrTx, userId: string): Promise<void> {
  await tx.delete(emailOutbox).where(and(eq(emailOutbox.userId, userId), eq(emailOutbox.status, "PENDING")));
}
