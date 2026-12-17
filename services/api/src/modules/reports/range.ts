import { type AnyColumn, type SQL, sql } from "drizzle-orm";

/**
 * Instantes que caen entre dos fechas locales, inclusive. Compara la columna sin transformarla para
 * que Postgres pueda usar su índice: con `(columna at time zone …)::date` recorre la tabla entera.
 */
export const localDayBetween = (column: SQL | SQL.Aliased | AnyColumn, from: string, to: string, timeZone: string): SQL =>
  sql`(${column} >= (${from}::date::timestamp at time zone ${timeZone}) and ${column} < ((${to}::date + 1)::timestamp at time zone ${timeZone}))`;
