import { index, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";

import { merchants } from "../merchants/schema";
import { users } from "../identity/schema";

/** Comercios guardados en la cuenta del cliente. */
export const customerFavorites = pgTable(
  "customer_favorites",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    merchantId: uuid("merchant_id").notNull().references(() => merchants.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.merchantId] }), index("customer_favorites_merchant_idx").on(t.merchantId)],
);
