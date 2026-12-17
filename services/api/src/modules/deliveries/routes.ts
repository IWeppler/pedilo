import { CourierStatus, DeliveryRatingKind, DeliveryStatus, Vehicle } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { courierUnreadByDelivery } from "../chat/service";
import { errorResponseSchema, errorResponses } from "../../lib/errors";
import { type AccountDeletionConfig, deleteAccount } from "../identity/account-deletion";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { courierRatingsForAdmin, deliveryRatingStates } from "../ratings/service";
import {
  acceptOffer,
  addMerchantCourier,
  cancelDeliveryByMerchant,
  courierUpdateStatus,
  declineOffer,
  DEFAULT_OFFER_MINUTES,
  getMerchantCourierAccount,
  getMyCourier,
  getCourierEarnings,
  listCourierBalances,
  listMerchantCourierBalances,
  recordCourierPayment,
  resetPinAttempts,
  courierActivityForAdmin,
  listCouriersForAdmin,
  listMerchantCouriers,
  listMerchantDeliveries,
  listMyDeliveries,
  listOffers,
  registerCourier,
  registerCourierPushToken,
  removeMerchantCourier,
  reofferDelivery,
  unregisterCourierPushToken,
  reviewCourier,
  updateCourierLocation,
  updateMyCourier,
} from "./service";

const vehicleSchema = z.enum(Object.values(Vehicle) as [Vehicle, ...Vehicle[]]);
const courierStatusSchema = z.enum(Object.values(CourierStatus) as [CourierStatus, ...CourierStatus[]]);
const deliveryStatusSchema = z.enum(Object.values(DeliveryStatus) as [DeliveryStatus, ...DeliveryStatus[]]);
const money = z.number().int().min(0).max(10_000_000);

const courierSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  phone: z.string(),
  vehicle: vehicleSchema,
  cityId: z.uuid(),
  minFeeMinor: z.number().int(),
  status: courierStatusSchema,
  statusReason: z.string().nullable(),
  available: z.boolean(),
  createdAt: z.string(),
});
const myCourierSchema = courierSchema.extend({
  teams: z
    .array(z.object({ merchantId: z.uuid(), name: z.string() }))
    .describe("Comercios que te sumaron a su equipo: ves sus ofertas antes que el resto (ADR 0052)"),
});
const merchantCourierSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  vehicle: vehicleSchema,
  available: z.boolean().describe("Puso «Disponible» en la app"),
  addedAt: z.string(),
});
const adminCourierSchema = courierSchema.extend({ userId: z.uuid(), lastSeenAt: z.string().nullable() });
const courierActivity = z.object({
  deliveries: z.number().int().describe("Entregas hechas"),
  deliveries30d: z.number().int().describe("Entregas de los últimos 30 días"),
  lastDeliveryAt: z.string().nullable(),
});

const offerSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  pickupName: z.string(),
  pickupAddress: z.string(),
  dropoffArea: z.string().describe("Zona aproximada: la dirección exacta se ve recién al aceptar"),
  packageDescription: z.string(),
  courierFeeMinor: z.number().int(),
  tipMinor: z.number().int(),
  cashToCollectMinor: z.number().int().describe("Efectivo a cobrar al cliente (se le debe al comercio)"),
  pickupReady: z.boolean().describe("La comida ya está lista; si no, el comercio la está preparando"),
  expiresAt: z.string().describe("Hora del servidor"),
  priority: z.boolean().describe("Sos repartidor del comercio y la ves antes que el resto (ADR 0052)"),
});

const latLngSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const courierLocationSchema = z.object({
  lat: z.number(),
  lng: z.number(),
  accuracyM: z.number().int().nullable().describe("Precisión del GPS en metros"),
  recordedAt: z.string().describe("Cuándo se tomó el punto (hora del servidor)"),
});

const deliverySchema = z.object({
  id: z.uuid(),
  orderId: z.uuid().nullable(),
  reference: z.string(),
  status: deliveryStatusSchema,
  version: z.number().int(),
  city: z.string().describe("«Tostado, Santa Fe». Las direcciones vienen sin ciudad"),
  pickup: z.object({
    name: z.string(),
    address: z.string(),
    phone: z.string().nullable(),
    location: latLngSchema.nullable().describe("Dónde está el comercio, si lo marcó en el mapa (ADR 0081)"),
  }),
  dropoff: z.object({
    area: z.string(),
    address: z.string().nullable(),
    notes: z.string().nullable(),
    location: latLngSchema.nullable().describe("Punto exacto que marcó el cliente (ADR 0023); solo con el reparto asignado"),
  }),
  recipient: z.object({ name: z.string(), phone: z.string().nullable() }).nullable(),
  packageDescription: z.string(),
  courierFeeMinor: z.number().int(),
  tipMinor: z.number().int(),
  cashToCollectMinor: z.number().int(),
  pickupReady: z.boolean().describe("La comida ya está lista para retirar"),
  courier: z.object({ id: z.uuid(), name: z.string(), phone: z.string(), vehicle: vehicleSchema }).nullable(),
  pinRequired: z.boolean().describe("Para marcar entregado hay que ingresar el PIN del cliente"),
  pin: z.string().nullable().describe("Solo para el comercio; el repartidor nunca lo recibe"),
  pinLocked: z.boolean().describe("Demasiados intentos: el comercio tiene que desbloquearlo"),
  courierLocation: courierLocationSchema
    .nullable()
    .describe("Última ubicación del repartidor con el reparto en curso. Solo para el comercio (ADR 0022)"),
  offerExpiresAt: z.string().nullable(),
  priorityUntil: z.string().nullable().describe("Con la oferta publicada: hasta cuándo es solo para los repartidores del comercio (ADR 0052)"),
  statusReason: z.string().nullable(),
  assignedAt: z.string().nullable(),
  pickedUpAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const earningsPeriodSchema = z.object({
  delivered: z.number().int(),
  failed: z.number().int(),
  earnedMinor: z.number().int().describe("Tarifas y propinas de lo entregado. Es lo generado, no lo cobrado"),
  tipsMinor: z.number().int().describe("Cuánto de eso es propina"),
});

const accountEntrySchema = z.object({
  id: z.uuid(),
  kind: z.enum(["DELIVERY_FEE", "CASH_COLLECTED", "PAYMENT"]),
  amountMinor: z.number().int(),
  description: z.string(),
  deliveryId: z.uuid().nullable(),
  createdAt: z.string(),
});
const courierAccountSchema = z.object({
  courier: z.object({ id: z.uuid(), name: z.string(), phone: z.string(), vehicle: vehicleSchema }),
  balanceMinor: z.number().int(),
  entries: z.array(accountEntrySchema),
});

const phone = z.string().trim().regex(/^[0-9+()\s-]{8,24}$/, "Teléfono inválido");
const deliveryParams = z.object({ deliveryId: z.uuid() });
const merchantDeliveryParams = z.object({ merchantId: z.uuid(), deliveryId: z.uuid() });
const security = [{ bearerAuth: [] }];

export const deliveryRoutes: FastifyPluginAsyncZod<{ db: Db; accountDeletion: AccountDeletionConfig }> = async (app, { db, accountDeletion }) => {
  // --- Repartidor ---

  app.post(
    "/courier/profile",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Registrarse como repartidor",
        description: "Queda en revisión hasta que un admin lo aprueba. 409 ALREADY_REGISTERED.",
        security,
        body: z.object({
          displayName: z.string().trim().min(2).max(80),
          phone,
          vehicle: vehicleSchema,
          cityId: z.uuid(),
          minFeeMinor: money.optional().describe("No ver ofertas que paguen menos (centavos)"),
        }),
        response: { 201: courierSchema, ...errorResponses },
      },
    },
    async (request, reply) => reply.code(201).send(await registerCourier(db, authOf(request).userId, request.body)),
  );

  app.get(
    "/courier/me",
    { onRequest: requireAuth, schema: { tags: ["couriers"], summary: "Mi perfil de repartidor", security, response: { 200: myCourierSchema, ...errorResponses } } },
    (request) => getMyCourier(db, authOf(request).userId),
  );

  app.patch(
    "/courier/me",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Disponibilidad, tarifa mínima y datos",
        description: "Ponerse disponible requiere perfil aprobado.",
        security,
        body: z
          .object({
            available: z.boolean(),
            minFeeMinor: money,
            displayName: z.string().trim().min(2).max(80),
            phone,
            vehicle: vehicleSchema,
          })
          .partial(),
        response: { 200: courierSchema, ...errorResponses },
      },
    },
    (request) => updateMyCourier(db, authOf(request).userId, request.body),
  );

  app.delete(
    "/courier/me",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Eliminar mi cuenta de repartidor",
        description:
          "Borra el usuario y el acceso en Supabase Auth. Los envíos y las cuentas con los comercios quedan sin su nombre ni teléfono. 409 con `reason` ACTIVE_DELIVERIES (envío en curso), OWES_MERCHANT (le debe efectivo a un comercio), ACTIVE_ORDERS (pedido en curso como cliente) o ACCOUNT_HAS_ROLES (cuenta de comercio o admin). 503 como en `/customer/me`.",
        security,
        response: { 204: z.null(), ...errorResponses, 503: errorResponseSchema },
      },
    },
    async (request, reply) => {
      const auth = authOf(request);
      await deleteAccount(db, auth, { userId: auth.userId, requestId: request.id }, accountDeletion, "courier");
      return reply.code(204).send(null);
    },
  );

  const expoTokenBody = z.object({ expoToken: z.string().regex(/^Expo(nent)?PushToken\[[^\]]+\]$/, "Token de Expo inválido") });

  app.post(
    "/courier/push-token",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Registrar el celular para recibir ofertas con la app cerrada",
        description: "Token de Expo Push (ExponentPushToken[...]). Idempotente; si el celular era de otro repartidor, pasa a ser mío (ADR 0025).",
        security,
        body: expoTokenBody,
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await registerCourierPushToken(db, authOf(request).userId, request.body.expoToken);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/courier/push-token/remove",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Dejar de recibir avisos en este celular",
        description: "Al cerrar sesión. Idempotente.",
        security,
        body: expoTokenBody,
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await unregisterCourierPushToken(db, authOf(request).userId, request.body.expoToken);
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/courier/offers",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Ofertas abiertas en mi ciudad",
        description: "Solo si estoy disponible. Las que pagan menos que mi mínimo o que rechacé no aparecen. Sin la dirección exacta.",
        security,
        response: { 200: z.array(offerSchema), ...errorResponses },
      },
    },
    (request) => listOffers(db, authOf(request).userId),
  );

  app.post(
    "/courier/offers/:deliveryId/accept",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Aceptar una oferta",
        description:
          "Atómico: si dos repartidores aceptan a la vez, gana uno. 409 OFFER_TAKEN, OFFER_EXPIRED u OFFER_RESERVED (todavía es para los repartidores del comercio).",
        security,
        params: deliveryParams,
        response: { 200: deliverySchema, ...errorResponses },
      },
    },
    (request) => acceptOffer(db, authOf(request).userId, request.params.deliveryId),
  );

  app.post(
    "/courier/offers/:deliveryId/decline",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Rechazar una oferta (no penaliza)",
        security,
        params: deliveryParams,
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await declineOffer(db, authOf(request).userId, request.params.deliveryId);
      return reply.code(204).send(null);
    },
  );

  app.get(
    "/courier/deliveries",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Mis repartos: en curso o terminados",
        security,
        querystring: z.object({ scope: z.enum(["active", "done"]).default("active") }),
        response: {
          200: z.array(
            deliverySchema.extend({
              pickupRating: z
                .object({ stars: z.number().int().nullable(), ratableUntil: z.string().nullable() })
                .describe("Calificación del retiro (ADR 0044): las estrellas que diste, o hasta cuándo podés calificar"),
              chatUnread: z.number().int().describe("Mensajes del cliente sin leer (ADR 0058)"),
            }),
          ),
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const list = await listMyDeliveries(db, authOf(request).userId, request.query.scope);
      const [states, unread] = await Promise.all([
        deliveryRatingStates(db, DeliveryRatingKind.PICKUP_BY_COURIER, { ids: list.map((d) => d.id) }).then(
          (r) => new Map(r.map((s) => [s.deliveryId, s])),
        ),
        courierUnreadByDelivery(
          db,
          list.map((d) => ({ id: d.id, orderId: d.orderId, courierId: d.courier?.id ?? null })),
        ),
      ]);
      return list.map((d) => {
        const s = states.get(d.id);
        return {
          ...d,
          pickupRating: { stars: s?.stars ?? null, ratableUntil: s?.ratableUntil ?? null },
          chatUnread: unread.get(d.id) ?? 0,
        };
      });
    },
  );

  app.post(
    "/courier/deliveries/:deliveryId/status",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Avanzar el estado de mi reparto",
        description:
          "Solo las acciones de `courierDeliveryActions` (@pedilo/domain). `eventId` lo genera la app por acción: " +
          "reintentar con el mismo no duplica nada (SPEC §9.3). El teléfono del destinatario se oculta al terminar el reparto. " +
          "Entregado con PIN: 409 PIN_INVALID (con `attemptsLeft`) o PIN_LOCKED.",
        security,
        params: deliveryParams,
        body: z.object({
          to: deliveryStatusSchema,
          reason: z.string().trim().max(300).nullable().optional(),
          eventId: z.string().min(8).max(100),
          pin: z.string().trim().regex(/^[0-9]{4}$/, "El PIN tiene 4 dígitos").nullable().optional().describe("Obligatorio para DELIVERED si el reparto pide PIN"),
        }),
        response: { 200: deliverySchema, ...errorResponses },
      },
    },
    (request) => courierUpdateStatus(db, authOf(request).userId, request.params.deliveryId, request.body),
  );

  app.put(
    "/courier/location",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Compartir mi ubicación durante un reparto",
        description:
          "Seguimiento en vivo (ADR 0022). Solo se guarda el último punto y solo con un reparto en curso; " +
          "sin repartos activos se borra y responde `sharing: false` (la app deja de mandar). " +
          "`ageMs`: antigüedad del punto según el teléfono (no su hora, por si el reloj está mal).",
        security,
        body: z.object({
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
          accuracyM: z.number().min(0).max(100_000).nullable().optional(),
          ageMs: z.number().int().min(0).max(86_400_000).optional(),
        }),
        response: { 200: z.object({ sharing: z.boolean() }), ...errorResponses },
      },
    },
    (request) => updateCourierLocation(db, authOf(request).userId, request.body),
  );

  // --- Comercio ---

  app.get(
    "/merchants/:merchantId/deliveries",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Repartos del comercio (últimos 100)",
        security,
        params: z.object({ merchantId: z.uuid() }),
        response: { 200: z.array(deliverySchema), ...errorResponses },
      },
    },
    (request) => listMerchantDeliveries(db, request.params.merchantId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/deliveries/:deliveryId/reoffer",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Volver a ofertar (o subir la tarifa)",
        description: "Desde OFFERED, OFFER_EXPIRED o COURIER_CANCELLED. Quienes la habían rechazado la vuelven a ver.",
        security,
        params: merchantDeliveryParams,
        body: z.object({ feeMinor: money, offerMinutes: z.number().int().min(2).max(60).optional() }),
        response: { 200: deliverySchema, ...errorResponses },
      },
    },
    (request) =>
      reofferDelivery(
        db,
        request.params.merchantId,
        request.params.deliveryId,
        { feeMinor: request.body.feeMinor, offerMinutes: request.body.offerMinutes ?? DEFAULT_OFFER_MINUTES },
        authOf(request).userId,
      ),
  );

  app.post(
    "/merchants/:merchantId/deliveries/:deliveryId/cancel",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Cancelar la búsqueda o el reparto antes del retiro",
        description: "409 ALREADY_PICKED_UP si el repartidor ya lo retiró. El pedido sigue; se puede enviar por cuenta propia.",
        security,
        params: merchantDeliveryParams,
        body: z.object({ reason: z.string().trim().min(3).max(300) }),
        response: { 200: deliverySchema, ...errorResponses },
      },
    },
    (request) =>
      cancelDeliveryByMerchant(db, request.params.merchantId, request.params.deliveryId, request.body.reason, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/deliveries/:deliveryId/reset-pin",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Desbloquear el PIN de entrega",
        description: "Vuelve a cero los intentos (p. ej. después de confirmar por teléfono con el cliente).",
        security,
        params: merchantDeliveryParams,
        response: { 200: deliverySchema, ...errorResponses },
      },
    },
    (request) => resetPinAttempts(db, request.params.merchantId, request.params.deliveryId, authOf(request).userId),
  );

  // --- Repartidores del comercio (ADR 0052) ---

  app.get(
    "/merchants/:merchantId/couriers",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Repartidores del comercio",
        description: "Ven primero las ofertas del comercio, durante 90 segundos, antes que el resto de la ciudad.",
        security,
        params: z.object({ merchantId: z.uuid() }),
        response: { 200: z.array(merchantCourierSchema), ...errorResponses },
      },
    },
    (request) => listMerchantCouriers(db, request.params.merchantId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/couriers",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Sumar un repartidor al equipo",
        description: "Solo el dueño. Por teléfono: tiene que estar aprobado en una ciudad donde el comercio tiene local. 404 si no hay uno.",
        security,
        params: z.object({ merchantId: z.uuid() }),
        body: z.object({ phone }),
        response: { 200: z.array(merchantCourierSchema), ...errorResponses },
      },
    },
    (request) =>
      addMerchantCourier(db, request.params.merchantId, request.body.phone, { userId: authOf(request).userId, requestId: request.id }),
  );

  app.delete(
    "/merchants/:merchantId/couriers/:courierId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Sacar un repartidor del equipo",
        description: "Solo el dueño. Sigue viendo las ofertas del comercio, pero sin prioridad.",
        security,
        params: z.object({ merchantId: z.uuid(), courierId: z.uuid() }),
        response: { 200: z.array(merchantCourierSchema), ...errorResponses },
      },
    },
    (request) =>
      removeMerchantCourier(db, request.params.merchantId, request.params.courierId, { userId: authOf(request).userId, requestId: request.id }),
  );

  // --- Cuenta comercio ↔ repartidor (ADR 0016) ---

  app.get(
    "/merchants/:merchantId/courier-balances",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Saldos con cada repartidor",
        description: "Positivo: el comercio le debe al repartidor. Negativo: el repartidor le debe efectivo al comercio.",
        security,
        params: z.object({ merchantId: z.uuid() }),
        response: {
          200: z.array(
            z.object({
              courier: z.object({ id: z.uuid(), name: z.string(), phone: z.string(), vehicle: vehicleSchema }),
              balanceMinor: z.number().int(),
              lastEntryAt: z.string(),
            }),
          ),
          ...errorResponses,
        },
      },
    },
    (request) => listMerchantCourierBalances(db, request.params.merchantId, authOf(request).userId),
  );

  app.get(
    "/merchants/:merchantId/courier-balances/:courierId",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Movimientos con un repartidor",
        security,
        params: z.object({ merchantId: z.uuid(), courierId: z.uuid() }),
        response: { 200: courierAccountSchema, ...errorResponses },
      },
    },
    (request) => getMerchantCourierAccount(db, request.params.merchantId, request.params.courierId, authOf(request).userId),
  );

  app.post(
    "/merchants/:merchantId/courier-balances/:courierId/payments",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Registrar un pago con el repartidor",
        description: "TO_COURIER: le pagaste. FROM_COURIER: te rindió el efectivo. No se editan: un error se corrige con otro pago.",
        security,
        params: z.object({ merchantId: z.uuid(), courierId: z.uuid() }),
        body: z.object({
          direction: z.enum(["TO_COURIER", "FROM_COURIER"]),
          amountMinor: z.number().int().min(1).max(100_000_000),
          note: z.string().trim().max(200).nullable().optional(),
        }),
        response: { 201: courierAccountSchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply.code(201).send(
        await recordCourierPayment(db, request.params.merchantId, request.params.courierId, request.body, {
          userId: authOf(request).userId,
          requestId: request.id,
        }),
      ),
  );

  app.get(
    "/courier/balances",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Mis saldos con cada comercio",
        description: "Positivo: el comercio te debe. Negativo: le debés el efectivo que cobraste.",
        security,
        response: {
          200: z.array(z.object({ merchant: z.object({ id: z.uuid(), name: z.string() }), balanceMinor: z.number().int(), entries: z.array(accountEntrySchema) })),
          ...errorResponses,
        },
      },
    },
    (request) => listCourierBalances(db, authOf(request).userId),
  );

  app.get(
    "/courier/earnings",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["couriers"],
        summary: "Lo que generé: hoy, esta semana, la pasada y este mes",
        description: "Con los días de la ciudad del repartidor; la semana empieza el lunes (ADR 0084).",
        security,
        response: {
          200: z.object({ today: earningsPeriodSchema, thisWeek: earningsPeriodSchema, lastWeek: earningsPeriodSchema, thisMonth: earningsPeriodSchema }),
          ...errorResponses,
        },
      },
    },
    (request) => getCourierEarnings(db, authOf(request).userId),
  );

  // --- Admin ---

  app.get(
    "/admin/couriers",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["couriers"],
        summary: "Repartidores (moderación)",
        security,
        querystring: z.object({ status: courierStatusSchema.optional() }),
        response: {
          200: z.array(
            adminCourierSchema.extend({
              activity: courierActivity,
              rating: z
                .object({
                  summary: z
                    .object({ average: z.number(), count: z.number().int(), distribution: z.array(z.number().int()).length(5) })
                    .nullable(),
                  recent: z.array(
                    z.object({
                      kind: z.enum(["COURIER_BY_CUSTOMER", "COURIER_BY_MERCHANT", "PICKUP_BY_COURIER"]),
                      reference: z.string(),
                      stars: z.number().int(),
                      comment: z.string(),
                      createdAt: z.string(),
                    }),
                  ),
                })
                .describe("Cómo lo califican clientes y comercios (ADR 0044): todas, con los últimos comentarios"),
            }),
          ),
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const list = await listCouriersForAdmin(db, request.query.status);
      const [ratings, activity] = await Promise.all([courierRatingsForAdmin(db, list.map((c) => c.id)), courierActivityForAdmin(db)]);
      return list.map((c) => ({ ...c, activity: activity.get(c.id) ?? { deliveries: 0, deliveries30d: 0, lastDeliveryAt: null }, rating: ratings.get(c.id) ?? { summary: null, recent: [] } }));
    },
  );

  app.post(
    "/admin/couriers/:courierId/review",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["couriers"],
        summary: "Aprobar, rechazar o suspender un repartidor",
        description: "Rechazar y suspender exigen motivo. Suspender lo saca de disponible.",
        security,
        params: z.object({ courierId: z.uuid() }),
        body: z.object({ status: z.enum(["APPROVED", "REJECTED", "SUSPENDED"]), reason: z.string().trim().max(300).nullable().optional() }),
        response: { 200: adminCourierSchema, ...errorResponses },
      },
    },
    (request) =>
      reviewCourier(db, request.params.courierId, request.body.status, request.body.reason ?? null, {
        userId: authOf(request).userId,
        requestId: request.id,
      }),
  );
};
