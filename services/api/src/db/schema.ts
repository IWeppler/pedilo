/**
 * Agregador de tablas para drizzle-kit y el cliente de base de datos.
 * Cada módulo es dueño de su `schema.ts`; los módulos no importan tablas de otros módulos.
 */
export * from "../modules/identity/schema";
export * from "../modules/customers/schema";
export * from "../modules/audit/schema";
export * from "../modules/geography/schema";
export * from "../modules/catalog/schema";
export * from "../modules/merchants/schema";
export * from "../modules/menu/schema";
export * from "../modules/orders/schema";
export * from "../modules/notifications/schema";
export * from "../modules/billing/schema";
export * from "../modules/deliveries/schema";
export * from "../modules/claims/schema";
export * from "../modules/payments/schema";
export * from "../modules/promotions/schema";
export * from "../modules/ratings/schema";
export * from "../modules/ads/schema";
export * from "../modules/chat/schema";
export * from "../modules/ai/schema";
export * from "../modules/interest/schema";
export * from "../modules/campaigns/schema";
