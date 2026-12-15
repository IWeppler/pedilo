import type { ChatRole, ChatThread, ContactKind } from "@pedilo/domain";
import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { orders } from "../orders/schema";

/**
 * Mensajes del chat del pedido (ADR 0058). Dos conversaciones por pedido: con el comercio y con el
 * repartidor. La del repartidor guarda cuál: si el envío se reasigna, el nuevo no lee lo anterior.
 */
export const orderMessages = pgTable(
  "order_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    thread: text("thread").$type<ChatThread>().notNull(),
    sender: text("sender").$type<ChatRole>().notNull(),
    /** Conversación con el repartidor: cuál repartidor. */
    courierId: uuid("courier_id"),
    /** Usuario del comercio o del repartidor que escribió (el cliente se identifica con el pedido). */
    senderUserId: uuid("sender_user_id"),
    body: text("body").notNull(),
    /** Se ocultó un teléfono, un mail o un link. */
    hidden: boolean("hidden").notNull().default(false),
    /** Qué tipos de dato se taparon (ADR 0077): PHONE, EMAIL, LINK, HANDLE. Nunca el dato. */
    hiddenKinds: text("hidden_kinds").array().$type<ContactKind[]>().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("order_messages_order_idx").on(t.orderId, t.thread, t.createdAt),
    check("order_messages_thread_check", sql`${t.thread} IN ('MERCHANT', 'COURIER')`),
    check("order_messages_sender_check", sql`${t.sender} IN ('CUSTOMER', 'MERCHANT', 'COURIER')`),
    check("order_messages_courier_check", sql`${t.thread} <> 'COURIER' OR ${t.courierId} IS NOT NULL`),
  ],
);

/** Hasta cuándo leyó cada parte cada conversación: para los «sin leer» y no repetir avisos. */
export const orderChatReads = pgTable(
  "order_chat_reads",
  {
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    thread: text("thread").$type<ChatThread>().notNull(),
    reader: text("reader").$type<ChatRole>().notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.thread, t.reader] })],
);

export type OrderMessageRow = typeof orderMessages.$inferSelect;
