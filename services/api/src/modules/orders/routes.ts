import { canRateUntil, DeliveryRatingKind, ORDER_OUTCOME_LABELS, type OrderOutcome, OrderStatus } from "@pedilo/domain";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { OrderLimits } from "../../config";
import type { Db } from "../../db/client";
import { customerChatSummary, lastMerchantChatMessage, merchantUnreadByOrder } from "../chat/service";
import { AppError, badRequest, ErrorCode, errorResponses } from "../../lib/errors";
import { perAccount, perOrder } from "../../lib/rate-key";
import { readUpload, uploadDescription } from "../../lib/uploads";
import { deliveryRatingStates, ratingsForOrders } from "../ratings/service";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { getCustomerProfile } from "../identity/service";
import { getAdminOrder, searchAdminOrders } from "./admin-orders";
import { adminSearch } from "./admin-search";
import {
  acknowledgeMerchantOrders,
  answerLeakCheck,
  cancellationReport,
  cancelOrderByAdmin,
  cancelOrderByCustomer,
  confirmMerchantPayment,
  createOrder,
  getMerchantOrdersPulse,
  getOrderForCustomer,
  listBranchSlots,
  completedAtFor,
  listCustomerOrders,
  quoteOrder,
  registerOrderPushToken,
  listMerchantOrders,
  listPaymentDifferences,
  reportMerchantPaymentDifference,
  requestOrderDelivery,
  transitionMerchantOrder,
  uploadTransferReceipt,
} from "./service";

const latLngSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const statusSchema = z.enum(Object.values(OrderStatus) as [OrderStatus, ...OrderStatus[]]);

const orderSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  merchant: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }),
  branch: z.object({ id: z.uuid(), name: z.string(), address: z.string() }),
  status: statusSchema,
  statusReason: z.string().nullable(),
  fulfillmentType: z.enum(["PICKUP", "DELIVERY"]),
  paymentMethod: z.enum(["MERCADO_PAGO", "CASH", "TRANSFER"]),
  paymentStatus: z.string(),
  customer: z.object({ name: z.string(), phone: z.string() }),
  recipient: z.object({ name: z.string(), phone: z.string() }).nullable(),
  delivery: z
    .object({
      zoneName: z.string(),
      addressLine: z.string(),
      addressNotes: z.string().nullable(),
      location: latLngSchema.nullable().describe("Punto que marcó el cliente en el mapa (ADR 0023)"),
    })
    .nullable(),
  notes: z.string().nullable(),
  items: z.array(
    z.object({
      id: z.uuid(),
      productId: z.uuid().nullable().describe("Identificador actual del producto, si sigue existiendo"),
      productName: z.string(),
      variantId: z.uuid().nullable().describe("Variante elegida, si se puede volver a identificar"),
      variantName: z.string().nullable(),
      unitPriceMinor: z.number().int(),
      quantity: z.number().int(),
      totalMinor: z.number().int(),
      notes: z.string().nullable(),
      comboItems: z.array(z.object({ name: z.string(), quantity: z.number().int() })).describe("Combo (ADR 0046): lo que trae; vacío si no es combo"),
      options: z.array(
        z.object({ modifierId: z.uuid().nullable(), groupName: z.string(), name: z.string(), quantity: z.number().int(), priceDeltaMinor: z.number().int() }),
      ),
    }),
  ),
  subtotalMinor: z.number().int(),
  discountMinor: z.number().int().describe("Descuento de una promo del comercio (ADR 0030)"),
  platformDiscountMinor: z.number().int().describe("Descuento de una promo de Voyya (ADR 0047): se suma al del comercio"),
  platformPromotion: z
    .object({ title: z.string(), label: z.string(), code: z.string().nullable() })
    .nullable()
    .describe("Promo de Voyya aplicada: bienvenida, envío gratis, cupón de campaña o descuento por ciudad"),
  promotion: z
    .object({
      title: z.string(),
      label: z.string().describe("«20% off», «Envío gratis»"),
      code: z.string().nullable().describe("Código del cupón, si fue uno"),
      freeDelivery: z.boolean().describe("El descuento del comercio es el envío: se muestra el envío tachado"),
    })
    .nullable(),
  deliveryFeeMinor: z.number().int(),
  serviceFeeMinor: z.number().int().describe("Tarifa de servicio de Voyya (ADR 0049); 0 si no se cobra"),
  totalMinor: z.number().int().describe("subtotal − descuentos + envío + tarifa de servicio"),
  events: z.array(
    z.object({
      fromStatus: statusSchema.nullable(),
      toStatus: statusSchema,
      actorType: z.enum(["CUSTOMER", "MERCHANT", "SYSTEM"]),
      reason: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  acceptDeadlineAt: z.string().nullable().describe("Hasta cuándo el comercio puede aceptarlo; después vence solo"),
  eta: z
    .object({
      from: z.string(),
      to: z.string(),
      late: z.boolean().describe("La franja se corrió más de 5 min de la prometida, o ya pasó"),
    })
    .nullable()
    .describe("Hora estimada de llegada o de retiro (ADR 0057); null si ya terminó o espera el pago"),
  acknowledgedAt: z.string().nullable().describe("Cuándo el comercio lo vio por primera vez"),
  scheduledFor: z.string().nullable().describe("Pedido programado: inicio de la franja de 30 min. null = lo antes posible"),
  transfer: z
    .object({ alias: z.string().nullable(), cbu: z.string().nullable(), holder: z.string() })
    .nullable()
    .describe("Datos para transferir (solo con pago por transferencia)"),
  paymentConfirmedAt: z.string().nullable().describe("Cuándo el comercio confirmó el cobro o la transferencia"),
  transferReceipt: z
    .object({ url: z.string(), uploadedAt: z.string() })
    .nullable()
    .describe("Comprobante que subió el cliente (opcional, ADR 0043). No prueba el pago: el comercio confirma igual"),
  cashPaysWithMinor: z.number().int().nullable().describe("Efectivo: con cuánto paga el cliente, para el vuelto; null = no lo dijo (ADR 0037)"),
  ageConfirmed: z.boolean().describe("El cliente confirmó ser mayor de 18 (pedido con productos +18)"),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** Lo que ve el comercio: el pedido más la comisión Voyya. El cliente nunca la ve. */
const merchantOrderSchema = orderSchema.extend({
  customer: z.object({
    name: z.string(),
    phone: z.string().nullable().describe("Oculto (null), salvo en un envío en curso con cadete propio y sin destinatario aparte (ADR 0077)"),
  }),
  recipient: z
    .object({ name: z.string(), phone: z.string().nullable().describe("Oculto (null), salvo en un envío en curso con cadete propio (ADR 0077)") })
    .nullable(),
  commission: z
    .object({
      amountMinor: z.number().int(),
      basisMinor: z.number().int(),
      plan: z.string(),
      pricingVersionId: z.string(),
      capMinor: z.number().int().nullable().describe("null = sin tope"),
      capApplied: z.boolean(),
    })
    .nullable()
    .describe("Comisión Voyya congelada al crear el pedido (ADR 0012)"),
});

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
  status: z.string().describe("DeliveryStatus (@pedilo/domain)"),
  version: z.number().int(),
  pickup: z.object({ name: z.string(), address: z.string(), phone: z.string().nullable() }),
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
  pickupReady: z.boolean().describe("El comercio ya marcó la comida como lista"),
  courier: z.object({ id: z.uuid(), name: z.string(), phone: z.string(), vehicle: z.string() }).nullable(),
  pinRequired: z.boolean().describe("Para marcar entregado hay que ingresar el PIN del cliente"),
  pin: z.string().nullable().describe("Solo para el comercio; el repartidor nunca lo recibe"),
  pinLocked: z.boolean().describe("Demasiados intentos: el comercio tiene que desbloquearlo"),
  courierLocation: courierLocationSchema.nullable().describe("Última ubicación del repartidor con el reparto en curso (ADR 0022)"),
  offerExpiresAt: z.string().nullable(),
  priorityUntil: z.string().nullable().describe("Con la oferta publicada: hasta cuándo es solo para los repartidores del comercio (ADR 0052)"),
  statusReason: z.string().nullable(),
  assignedAt: z.string().nullable(),
  pickedUpAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const merchantOrderWithDeliverySchema = merchantOrderSchema.extend({
  dispatch: deliverySchema.nullable().describe("Reparto con repartidor de Voyya (ADR 0014), si se pidió"),
});

/** Calificación del comercio al repartidor (ADR 0044); null si el reparto no tuvo repartidor. */
const merchantCourierRatingSchema = z
    .object({ stars: z.number().int().nullable(), ratableUntil: z.string().nullable() })
  .nullable()
  .describe("Calificación al repartidor (ADR 0044): las estrellas que dio, o hasta cuándo puede calificar");

const leakCheckSchema = z
  .object({
    answer: z.enum(["DELIVERED", "NOT_DELIVERED"]).nullable(),
    askableUntil: z.string().nullable().describe("Hasta cuándo puede contestar; null si ya contestó o pasó el plazo"),
  })
  .nullable()
  .describe("Control de fugas (ADR 0038): solo si el comercio canceló o rechazó el pedido");

/** Lo que ve el cliente: el pedido y, si va con repartidor de Voyya, su PIN y quién lo lleva. */
const chatSummarySchema = z.object({ open: z.boolean(), unread: z.number().int() });

const customerOrderSchema = orderSchema.extend({
  leakCheck: leakCheckSchema,
  chat: z
    .object({
      merchant: chatSummarySchema.nullable().describe("Con el comercio; null mientras espera el pago"),
      courier: chatSummarySchema.extend({ name: z.string() }).nullable().describe("Con el repartidor de Voyya, desde que lo toma"),
    })
    .describe("Chat del pedido (ADR 0058): si se puede escribir y cuántos mensajes sin leer"),
  branchLocation: latLngSchema.nullable().describe("Dónde está el local, para el mapa del seguimiento (ADR 0057)"),
  tracking: z
    .object({
      status: z.string(),
      pin: z.string().nullable().describe("Dáselo al repartidor al recibir el pedido"),
      courier: z
        .object({
          name: z.string(),
          vehicle: z.string(),
          rating: z
            .object({ average: z.number(), count: z.number().int() })
            .nullable()
            .describe("Promedio de los clientes; null hasta tener el mínimo para mostrarlo"),
          deliveries: z.number().int().describe("Envíos que entregó"),
        })
        .nullable(),
      courierLocation: courierLocationSchema
        .nullable()
        .describe("Dónde está el repartidor: solo con el pedido ya retirado y un punto de los últimos minutos (ADR 0022)"),
    })
    .nullable(),
});

/** Saca la comisión de lo que se le devuelve al cliente. */
const forCustomer = <T extends { commission: unknown }>({ commission: _commission, ...order }: T) => order;

const createOrderBody = z.object({
  merchantSlug: z.string().min(1).max(100),
  branchId: z.uuid(),
  fulfillmentType: z.enum(["PICKUP", "DELIVERY"]),
  recipient: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().regex(/^[0-9+()\s-]{8,24}$/, "Teléfono inválido")
      .refine((value) => value.replace(/\D/g, "").length >= 8, "Teléfono inválido"),
  }).nullable().optional().describe("Nombre y teléfono de otra persona que recibe el envío; no cambia los datos del cliente"),
  deliveryZoneId: z.uuid().optional(),
  deliveryAddress: z
    .object({
      line: z.string().trim().min(3).max(160),
      notes: z.string().trim().max(200).nullable().optional(),
      location: latLngSchema
        .nullable()
        .optional()
        .describe("Punto exacto marcado en el mapa (opcional, ADR 0023). 400 si queda a más de 30 km de la sucursal"),
    })
    .optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  couponCode: z
    .string()
    .trim()
    .max(20)
    .nullable()
    .optional()
    .describe("Cupón del comercio. Sin cupón se aplica sola la mejor oferta vigente (ADR 0030). 409 con reason COUPON_* si no sirve"),
  paymentMethod: z
    .enum(["CASH", "TRANSFER", "MERCADO_PAGO"])
    .optional()
    .describe("Efectivo por defecto. MERCADO_PAGO: el pedido queda esperando el pago con tarjeta (ADR 0021)"),
  cashPaysWithMinor: z
    .number()
    .int()
    .min(1)
    .max(100_000_000)
    .nullable()
    .optional()
    .describe("Efectivo: con cuánto paga (centavos), para que lleven el vuelto. 400 si no cubre el total (ADR 0037)"),
  ageConfirmed: z
    .boolean()
    .optional()
    .describe("Confirma ser mayor de 18. 409 AGE_CONFIRMATION_REQUIRED si el pedido tiene productos +18 y falta"),
  scheduledFor: z.iso
    .datetime({ offset: true })
    .optional()
    .describe("Programar: inicio de una franja de GET .../slots. Sin esto, lo antes posible"),
  source: z
    .object({ kind: z.enum(["BANNER", "OFFER", "CAMPAIGN"]), id: z.uuid() })
    .optional()
    .describe(
      "De dónde vino el pedido: el banner, la oferta o la campaña (ADR 0104) de la home que el cliente tocó antes de pedir en este comercio (ADR 0050). Si no es de este comercio se ignora; nunca hace fallar el pedido",
    ),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        variantId: z.uuid().nullable().optional(),
        modifiers: z.array(z.object({ modifierId: z.uuid(), quantity: z.number().int().min(1).max(10) })).max(60),
        quantity: z.number().int().min(1).max(50),
        notes: z.string().trim().max(200).nullable().optional(),
      }),
    )
    .min(1)
    .max(50),
});

const idempotencyHeaders = z.object({
  "idempotency-key": z
    .string()
    .min(8)
    .max(100)
    .describe("Clave única por intento de pedido (ADR 0005/0007). Reintentar con la misma clave devuelve el mismo pedido."),
});
const tokenHeaders = z.object({ "x-order-token": z.string().min(10).max(200).describe("Token de seguimiento del pedido") });
const orderParams = z.object({ orderId: z.uuid() });
const merchantParams = z.object({ merchantId: z.uuid() });
const security = [{ bearerAuth: [] }];

export const orderRoutes: FastifyPluginAsyncZod<{
  db: Db;
  orderTokenSecret: string;
  acceptTimeoutMs?: number | undefined;
  limits?: OrderLimits | undefined;
}> = async (app, { db, orderTokenSecret, acceptTimeoutMs, limits }) => {
  // Límites anti-abuso (ADR 0010). Sin `limits` (tests) no se aplican.
  const createLimit = limits?.perCustomerPer10Min ? { max: limits.perCustomerPer10Min, timeWindow: "10 minutes", keyGenerator: perAccount } : false;
  const trackLimit = limits ? { max: 120, timeWindow: "1 minute", keyGenerator: perOrder } : false;

  // --- Cliente (con cuenta registrada, ADR 0026; el seguimiento sigue con token, ADR 0007) ---

  app.post(
    "/public/orders",
    {
      config: { rateLimit: createLimit },
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Crear un pedido (cliente registrado; efectivo, transferencia o tarjeta; inmediato o programado)",
        description:
          "Requiere sesión y perfil completo: 401 sin sesión, 403 PROFILE_REQUIRED sin nombre y teléfono (ADR 0026). " +
          "El nombre y el teléfono del cliente son los del perfil. recipient permite indicar otra persona que recibe el envío. " +
          "Reusar la Idempotency-Key de otro cliente: 409 IDEMPOTENCY_KEY_REUSED. " +
          "La API recalcula precios, disponibilidad, horario, zona y mínimo. Errores de negocio: 409 con `details.reason` " +
          "(BRANCH_CLOSED, PRODUCT_UNAVAILABLE, ITEM_INVALID, MIN_ORDER_NOT_MET, PICKUP_NOT_AVAILABLE, DELIVERY_NOT_AVAILABLE, " +
          "PAYMENT_METHOD_NOT_AVAILABLE, SCHEDULING_DISABLED, SLOT_UNAVAILABLE, SLOT_FULL). " +
          "Anti-abuso: 429 RATE_LIMITED con `details.reason` IP_RATE_LIMIT, TOO_MANY_ACTIVE_ORDERS o DAILY_LIMIT (ADR 0010).",
        security,
        headers: idempotencyHeaders,
        body: createOrderBody,
        response: { 201: z.object({ order: orderSchema, trackingToken: z.string(), replayed: z.boolean() }), ...errorResponses },
      },
    },
    async (request, reply) => {
      const auth = authOf(request);
      // Nombre y teléfono salen de la cuenta, no del request: no se pueden inventar por pedido.
      const profile = await getCustomerProfile(db, auth);
      if (!profile) {
        throw new AppError(403, ErrorCode.FORBIDDEN, "Completá tu nombre y teléfono para hacer pedidos", { reason: "PROFILE_REQUIRED" });
      }
      const input = { ...request.body, customer: { name: profile.displayName, phone: profile.phone } };
      const result = await createOrder(db, input, request.headers["idempotency-key"], {
        secret: orderTokenSecret,
        customerUserId: auth.userId,
        ...(acceptTimeoutMs !== undefined && { acceptTimeoutMs }),
        ...(limits && { limits }),
      });
      return reply.code(201).send({ ...result, order: forCustomer(result.order) });
    },
  );

  app.get(
    "/public/merchants/:slug/branches/:branchId/slots",
    {
      schema: {
        tags: ["orders"],
        summary: "Franjas para programar un pedido",
        description:
          "Franjas de 30 min dentro del horario, desde ahora + anticipación mínima hasta el máximo de días. " +
          "`available: false` = sin cupo. Lista vacía si la sucursal no acepta programados.",
        params: z.object({ slug: z.string().min(1).max(100), branchId: z.uuid() }),
        response: {
          200: z.object({
            timezone: z.string(),
            slots: z.array(z.object({ startsAt: z.string(), available: z.boolean() })),
          }),
          404: errorResponses[404],
        },
      },
    },
    (request) => listBranchSlots(db, request.params.slug, request.params.branchId),
  );

  app.get(
    "/public/orders/:orderId",
    {
      config: { rateLimit: trackLimit },
      schema: {
        tags: ["orders"],
        summary: "Seguimiento de un pedido con su token",
        description: "404 si el pedido no existe o el token no corresponde.",
        headers: tokenHeaders,
        params: orderParams,
        response: { 200: customerOrderSchema, 404: errorResponses[404] },
      },
    },
    async (request) => {
      const order = forCustomer(await getOrderForCustomer(db, request.params.orderId, request.headers["x-order-token"], orderTokenSecret));
      return { ...order, chat: await customerChatSummary(db, order.id) };
    },
  );

  app.post(
    "/public/orders/quote",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Cotizar el pedido: subtotal, descuento de la promo, envío y total",
        description:
          "Mismas reglas que al pedir, sin crear nada (ADR 0030). Un cupón que no sirve vuelve en `couponError` con su `reason`; " +
          "si la oferta vigente descuenta más que el cupón, `couponOutdone`.",
        security,
        body: createOrderBody,
        response: {
          200: z.object({
            subtotalMinor: z.number().int(),
            discountMinor: z.number().int(),
            platformDiscountMinor: z.number().int().describe("Descuento de la promo de Voyya (ADR 0047)"),
            deliveryFeeMinor: z.number().int(),
            serviceFeeMinor: z.number().int().describe("Tarifa de servicio de Voyya (ADR 0049); 0 si no se cobra"),
            totalMinor: z.number().int(),
            promotion: z
              .object({ title: z.string(), label: z.string(), code: z.string().nullable(), freeDelivery: z.boolean() })
              .nullable()
              .describe("`freeDelivery`: el descuento del comercio es el envío"),
            platformPromotion: z.object({ title: z.string(), label: z.string(), code: z.string().nullable() }).nullable(),
            couponOutdone: z.boolean(),
            couponError: z.object({ reason: z.string(), message: z.string() }).nullable(),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => quoteOrder(db, request.body, authOf(request).userId),
  );

  app.get(
    "/customer/orders",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["customers"],
        summary: "Mis pedidos (hechos con mi cuenta)",
        description: "Los últimos 50, con el token de seguimiento para abrirlos desde cualquier celular (ADR 0026).",
        security: [{ bearerAuth: [] }],
        response: {
          200: z.array(
            z.object({
              id: z.uuid(),
              code: z.string(),
              merchantName: z.string(),
              merchantSlug: z.string(),
              itemsSummary: z.string().describe("«2× Muzzarella, Coca 1,5 L»"),
              rating: z.number().int().nullable().describe("Estrellas que le diste al comercio (ADR 0031)"),
              ratableUntil: z.string().nullable().describe("Hasta cuándo podés calificarlo; null si ya lo calificaste o no se puede"),
              courierRating: z.number().int().nullable().describe("Estrellas que le diste al repartidor (ADR 0044)"),
              courierRatableUntil: z
                .string()
                .nullable()
                .describe("Hasta cuándo podés calificar al repartidor; null si ya lo calificaste o no hubo repartidor de Voyya"),
              status: statusSchema,
              outcome: z
                .enum(Object.keys(ORDER_OUTCOME_LABELS) as [OrderOutcome, ...OrderOutcome[]])
                .nullable()
                .describe("Cómo terminó si no llegó a destino (quién lo canceló, no respondieron…); null si sigue en curso o se entregó"),
              outcomeReason: z.string().nullable().describe("Lo que escribió el comercio al rechazarlo o cancelarlo"),
              fulfillmentType: z.enum(["PICKUP", "DELIVERY"]),
              totalMinor: z.number().int(),
              createdAt: z.string(),
              trackingToken: z.string(),
            }),
          ),
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const list = await listCustomerOrders(db, authOf(request).userId, orderTokenSecret);
      const ids = list.map((o) => o.id);
      const [completed, ratings, courier] = await Promise.all([
        completedAtFor(db, ids),
        ratingsForOrders(db, ids),
        deliveryRatingStates(db, DeliveryRatingKind.COURIER_BY_CUSTOMER, { orderIds: ids }),
      ]);
      const courierBy = new Map(courier.map((s) => [s.orderId, s]));
      const now = new Date();
      return list.map((o) => {
        const done = completed.get(o.id);
        const until = done ? canRateUntil(done) : null;
        const rating = ratings.get(o.id) ?? null;
        const c = courierBy.get(o.id);
        return {
          ...o,
          rating,
          ratableUntil: rating === null && until && until > now ? until.toISOString() : null,
          courierRating: c?.stars ?? null,
          courierRatableUntil: c?.ratableUntil ?? null,
        };
      });
    },
  );

  app.put(
    "/public/orders/:orderId/transfer-receipt",
    {
      config: { rateLimit: trackLimit },
      schema: {
        tags: ["orders"],
        summary: "Subir el comprobante de la transferencia (opcional)",
        description:
          uploadDescription +
          " Uno por pedido: subir otro lo reemplaza. No cambia el estado del pago (ADR 0043). " +
          "409 con `reason` NOT_A_TRANSFER o PAYMENT_NOT_PENDING (el comercio ya confirmó).",
        consumes: ["multipart/form-data"],
        headers: tokenHeaders,
        params: orderParams,
        response: { 200: customerOrderSchema, ...errorResponses },
      },
    },
    async (request) => {
      const order = forCustomer(
        await uploadTransferReceipt(db, request.params.orderId, request.headers["x-order-token"], orderTokenSecret, await readUpload(request)),
      );
      return { ...order, chat: await customerChatSummary(db, order.id) };
    },
  );

  app.post(
    "/public/orders/:orderId/leak-check",
    {
      config: { rateLimit: trackLimit },
      schema: {
        tags: ["orders"],
        summary: "¿Te entregaron el pedido igual? (control de fugas)",
        description:
          "Solo en pedidos que el comercio canceló o rechazó, una vez y dentro de los 7 días (ADR 0038). " +
          "409 con `reason` LEAK_CHECK_NOT_APPLICABLE, LEAK_CHECK_ANSWERED o LEAK_CHECK_CLOSED.",
        headers: tokenHeaders,
        params: orderParams,
        body: z.object({ delivered: z.boolean().describe("true = se lo entregaron igual (posible fuga)") }),
        response: { 200: z.object({ answer: z.enum(["DELIVERED", "NOT_DELIVERED"]) }), ...errorResponses },
      },
    },
    (request) => answerLeakCheck(db, request.params.orderId, request.headers["x-order-token"], orderTokenSecret, request.body.delivered),
  );

  app.get(
    "/admin/cancellations",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["orders"],
        summary: "Cancelaciones por comercio y posibles fugas (control de fugas)",
        description:
          "Tasa de pedidos rechazados o cancelados por el comercio y pedidos que el cliente dijo que le entregaron igual (ADR 0038). " +
          "`flagged`: tasa mayor al 10% con 10 pedidos o más, 3 o más en una semana, o alguna posible fuga.",
        security,
        querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
        response: {
          200: z.object({
            merchants: z.array(
              z.object({
                merchant: z.object({ id: z.uuid(), name: z.string() }),
                receivedOrders: z.number().int(),
                merchantCancellations: z.number().int(),
                cancellationRatePct: z.number().nullable(),
                lastWeekCancellations: z.number().int(),
                possibleLeaks: z.number().int(),
                strikes: z.number().int().describe("Advertencias por cancelaciones vigentes (0 a 3)"),
                flagged: z.boolean(),
              }),
            ),
            possibleLeaks: z.array(
              z.object({
                orderId: z.uuid(),
                code: z.string(),
                merchant: z.object({ id: z.uuid(), name: z.string() }),
                totalMinor: z.number().int(),
                cancelledAt: z.string(),
                cancelReason: z.string().nullable(),
                answeredAt: z.string(),
              }),
            ),
            repeatPairs: z
              .array(
                z.object({
                  merchant: z.object({ id: z.uuid(), name: z.string() }),
                  customerName: z.string(),
                  customerPhone: z.string(),
                  cancellations: z.number().int(),
                  codes: z.array(z.string()),
                }),
              )
              .describe("El mismo cliente con 2 o más pedidos cancelados por el mismo comercio en el período"),
            cancelledAfterPickup: z
              .array(z.object({ orderId: z.uuid(), code: z.string(), merchant: z.object({ id: z.uuid(), name: z.string() }), cancelledAt: z.string() }))
              .describe("Pedidos cancelados por el comercio que igual retiró o entregó un repartidor"),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => cancellationReport(db, request.query.days),
  );

  app.get(
    "/admin/orders",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["orders"],
        summary: "Buscar pedidos (soporte, ADR 0102)",
        description:
          "q busca por código (prefijo, con o sin #), teléfono del cliente (por dígitos, desde 6) o nombre del cliente o del comercio. " +
          "Más nuevos primero, de a 50; para seguir, pasá nextBefore como before.",
        security,
        querystring: z.object({
          q: z.string().trim().max(80).optional(),
          scope: z.enum(["active", "done", "all"]).optional().describe("active: en curso; done: terminados. Por defecto, todos"),
          merchantId: z.uuid().optional(),
          before: z.iso.datetime().optional(),
          limit: z.coerce.number().int().min(1).max(50).optional(),
        }),
        response: {
          200: z.object({
            orders: z.array(
              z.object({
                id: z.uuid(),
                code: z.string(),
                status: statusSchema,
                merchant: z.object({ id: z.uuid(), name: z.string() }),
                customer: z.object({ name: z.string(), phone: z.string() }),
                fulfillmentType: z.enum(["PICKUP", "DELIVERY"]),
                paymentMethod: z.enum(["MERCADO_PAGO", "CASH", "TRANSFER"]),
                paymentStatus: z.string(),
                totalMinor: z.number().int(),
                scheduledFor: z.string().nullable(),
                createdAt: z.string(),
              }),
            ),
            nextBefore: z.string().nullable(),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => searchAdminOrders(db, request.query),
  );

  app.get(
    "/admin/search",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["orders"],
        summary: "Buscar en todo el panel (Ctrl+K, ADR 0102)",
        description:
          "Con un solo texto: pedidos (código, teléfono, nombres), comercios (nombre, razón social, teléfono), repartidores (nombre, teléfono) " +
          "y clientes (nombre, teléfono, email). Hasta 5 de cada uno. Sin importar mayúsculas ni tildes.",
        security,
        querystring: z.object({ q: z.string().trim().max(80) }),
        response: {
          200: z.object({
            orders: z.array(
              z.object({
                id: z.uuid(),
                code: z.string(),
                status: statusSchema,
                merchant: z.object({ id: z.uuid(), name: z.string() }),
                customer: z.object({ name: z.string(), phone: z.string() }),
                fulfillmentType: z.enum(["PICKUP", "DELIVERY"]),
                paymentMethod: z.enum(["MERCADO_PAGO", "CASH", "TRANSFER"]),
                paymentStatus: z.string(),
                totalMinor: z.number().int(),
                scheduledFor: z.string().nullable(),
                createdAt: z.string(),
              }),
            ),
            merchants: z.array(
              z.object({ id: z.uuid(), name: z.string(), status: z.enum(["DRAFT", "PENDING_REVIEW", "APPROVED", "REJECTED", "SUSPENDED"]), phone: z.string().nullable() }),
            ),
            couriers: z.array(z.object({ id: z.uuid(), name: z.string(), phone: z.string(), status: z.string() })),
            customers: z.array(z.object({ userId: z.uuid(), name: z.string(), phone: z.string(), email: z.string().nullable() })),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => adminSearch(db, request.query.q),
  );

  app.get(
    "/admin/orders/:orderId",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["orders"],
        summary: "Un pedido entero, para soporte (ADR 0102)",
        description: "Con el teléfono del cliente, la comisión, el reparto (sin el PIN) y los reclamos.",
        security,
        params: z.object({ orderId: z.uuid() }),
        response: {
          200: orderSchema.extend({
            commission: merchantOrderSchema.shape.commission,
            city: z.object({ id: z.uuid(), name: z.string() }).nullable(),
            dispatch: deliverySchema.nullable(),
            claims: z.array(z.object({ id: z.uuid(), reason: z.string(), status: z.string(), createdAt: z.string() })),
          }),
          ...errorResponses,
        },
      },
    },
    (request) => getAdminOrder(db, request.params.orderId),
  );

  app.post(
    "/admin/orders/cancel",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["orders"],
        summary: "Cancelar un pedido en curso a pedido del comercio",
        description:
          "Pasados 5 minutos de aceptado, el comercio ya no cancela solo: lo hace Voyya (ADR 0038). Se busca por comercio y código. " +
          "Cuenta como cancelación del comercio. 404 sin pedido en curso con ese código; 409 AMBIGUOUS_CODE si hay más de uno.",
        security,
        body: z.object({
          merchantId: z.uuid(),
          code: z.string().trim().min(3).max(12),
          reason: z.string().trim().min(5).max(300).describe("Lo ve el cliente"),
        }),
        response: { 200: orderSchema, ...errorResponses },
      },
    },
    async (request) => forCustomer(await cancelOrderByAdmin(db, request.body, authOf(request).userId)),
  );

  app.post(
    "/public/orders/:orderId/push-token",
    {
      schema: {
        tags: ["orders"],
        summary: "Registrar el celular para recibir avisos del pedido",
        description: "Token de Expo Push (ExponentPushToken[...]). Idempotente. Avisos de reclamos (ADR 0020).",
        headers: tokenHeaders,
        params: orderParams,
        body: z.object({ expoToken: z.string().regex(/^Expo(nent)?PushToken\[[^\]]+\]$/, "Token de Expo inválido") }),
        response: { 204: z.null(), ...errorResponses },
      },
    },
    async (request, reply) => {
      await registerOrderPushToken(db, request.params.orderId, request.headers["x-order-token"], orderTokenSecret, request.body.expoToken);
      return reply.code(204).send(null);
    },
  );

  app.post(
    "/public/orders/:orderId/cancel",
    {
      schema: {
        tags: ["orders"],
        summary: "Cancelar un pedido antes de que el comercio lo acepte",
        headers: tokenHeaders,
        params: orderParams,
        description: "Devuelve lo mismo que el seguimiento: la app reemplaza con esto el pedido en pantalla.",
        body: z.object({ reason: z.string().trim().max(200).nullable().optional() }).optional(),
        response: { 200: customerOrderSchema, ...errorResponses },
      },
    },
    async (request) => {
      const { orderId } = request.params;
      const token = request.headers["x-order-token"];
      await cancelOrderByCustomer(db, orderId, token, orderTokenSecret, request.body?.reason?.trim() || null);
      const order = forCustomer(await getOrderForCustomer(db, orderId, token, orderTokenSecret));
      return { ...order, chat: await customerChatSummary(db, orderId) };
    },
  );

  // --- Comercio ---

  app.get(
    "/merchants/:merchantId/orders",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Pedidos del comercio: en curso (más antiguos primero) o finalizados (últimos 50)",
        security,
        params: merchantParams,
        querystring: z.object({ scope: z.enum(["active", "done"]).default("active") }),
        response: {
          200: z.array(
            merchantOrderWithDeliverySchema.extend({
              courierRating: merchantCourierRatingSchema,
              chatUnread: z.number().int().describe("Mensajes del cliente sin leer (ADR 0058)"),
            }),
          ),
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const list = await listMerchantOrders(db, request.params.merchantId, authOf(request).userId, request.query.scope);
      const ids = list.flatMap((o) => (o.dispatch ? [o.dispatch.id] : []));
      const [states, unread] = await Promise.all([
        deliveryRatingStates(db, DeliveryRatingKind.COURIER_BY_MERCHANT, { ids }).then((r) => new Map(r.map((s) => [s.deliveryId, s]))),
        merchantUnreadByOrder(
          db,
          list.map((o) => o.id),
        ),
      ]);
      return list.map((o) => {
        const s = o.dispatch ? states.get(o.dispatch.id) : undefined;
        return { ...o, courierRating: s ? { stars: s.stars, ratableUntil: s.ratableUntil } : null, chatUnread: unread.get(o.id) ?? 0 };
      });
    },
  );

  app.post(
    "/merchants/:merchantId/orders/:orderId/transition",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Avanzar, rechazar o cancelar un pedido",
        description: "Solo las acciones de `merchantOrderActions` (@pedilo/domain). Rechazar/cancelar exigen motivo.",
        security,
        params: merchantParams.extend({ orderId: z.uuid() }),
        body: z.object({ to: statusSchema, reason: z.string().trim().max(300).nullable().optional() }),
        response: { 200: merchantOrderSchema, ...errorResponses },
      },
    },
    (request) => {
      if (request.body.to === OrderStatus.PLACED) throw badRequest("Estado destino inválido");
      return transitionMerchantOrder(
        db,
        request.params.merchantId,
        request.params.orderId,
        request.body.to,
        request.body.reason ?? null,
        authOf(request).userId,
      );
    },
  );

  app.get("/admin/payment-differences", {
    onRequest: requireAdmin,
    schema: {
      tags: ["orders"],
      security,
      response: { 200: z.array(z.object({
        orderId: z.uuid(), orderCode: z.string(), merchantName: z.string(), paymentStatus: z.string(),
        collectedMinor: z.number().int(), totalMinor: z.number().int(), reason: z.string(), reportedAt: z.string(),
      })), ...errorResponses },
    },
  }, () => listPaymentDifferences(db));

  app.post("/merchants/:merchantId/orders/:orderId/payment/difference", {
    onRequest: requireAuth,
    schema: {
      tags: ["orders"],
      security,
      params: merchantParams.extend({ orderId: z.uuid() }),
      body: z.object({ collectedMinor: z.number().int().nonnegative().max(2_147_483_647), reason: z.string().trim().min(1).max(300) }),
      response: { 200: z.object({ saved: z.literal(true) }), ...errorResponses },
    },
  }, async (request) => {
    await reportMerchantPaymentDifference(db, request.params.merchantId, request.params.orderId, {
      userId: authOf(request).userId, requestId: request.id,
    }, request.body);
    return { saved: true as const };
  });

  app.post(
    "/merchants/:merchantId/orders/:orderId/payment/confirm",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Confirmar que se cobró el efectivo o que llegó la transferencia",
        description: "Nunca automático (SPEC §8.3). Idempotente. 409 si el pago es digital o ya no se puede confirmar.",
        security,
        params: merchantParams.extend({ orderId: z.uuid() }),
        response: { 200: merchantOrderSchema, ...errorResponses },
      },
    },
    (request) =>
      confirmMerchantPayment(db, request.params.merchantId, request.params.orderId, {
        userId: authOf(request).userId,
        requestId: request.id,
      }),
  );

  app.post(
    "/merchants/:merchantId/orders/:orderId/delivery",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["deliveries"],
        summary: "Pedir un repartidor de Voyya para un pedido con envío",
        description:
          "Crea el reparto y publica la oferta a los repartidores de la ciudad. Tarifa sugerida: el costo de envío del pedido. " +
          "409 NOT_DELIVERY, INVALID_STATUS (antes de aceptar o ya salió) o DELIVERY_EXISTS.",
        security,
        params: merchantParams.extend({ orderId: z.uuid() }),
        body: z
          .object({
            feeMinor: z.number().int().min(0).max(10_000_000).optional().describe("Lo que le pagás al repartidor (centavos)"),
            offerMinutes: z.number().int().min(2).max(60).optional().describe("Minutos que dura la oferta (10)"),
            requirePin: z.boolean().optional().describe("Pedir el PIN del cliente al entregar (por defecto, sí)"),
          })
          .nullish(),
        response: { 201: merchantOrderWithDeliverySchema, ...errorResponses },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(await requestOrderDelivery(db, request.params.merchantId, request.params.orderId, request.body ?? {}, authOf(request).userId)),
  );

  // --- Avisos al comercio (SPEC §10) ---

  app.get(
    "/merchants/:merchantId/orders/pulse",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Resumen liviano para consultar cada pocos segundos",
        description:
          "`version` cambia cuando cambia cualquier pedido del comercio (entonces conviene recargar el tablero). " +
          "`waiting` lista los pedidos esperando confirmación; los que tienen `acknowledged: false` deben hacer sonar la alarma.",
        security,
        params: merchantParams,
        response: {
          200: z.object({
            version: z.string(),
            activeCount: z.number().int(),
            waiting: z.array(
              z.object({
                id: z.uuid(),
                code: z.string(),
                createdAt: z.string(),
                acceptDeadlineAt: z.string().nullable(),
                acknowledged: z.boolean(),
              }),
            ),
          }),
          ...errorResponses,
        },
      },
    },
    async (request) => {
      const pulse = await getMerchantOrdersPulse(db, request.params.merchantId, authOf(request).userId);
      // Un mensaje nuevo del cliente también refresca el tablero (ADR 0058).
      return { ...pulse, version: `${pulse.version}|${await lastMerchantChatMessage(db, request.params.merchantId)}` };
    },
  );

  app.post(
    "/merchants/:merchantId/orders/ack",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["orders"],
        summary: "Marcar pedidos como vistos (apaga la alarma)",
        description: "Idempotente: los pedidos ya vistos o de otro comercio se ignoran.",
        security,
        params: merchantParams,
        body: z.object({ orderIds: z.array(z.uuid()).min(1).max(100) }),
        response: { 200: z.object({ acknowledged: z.number().int() }), ...errorResponses },
      },
    },
    (request) => acknowledgeMerchantOrders(db, request.params.merchantId, authOf(request).userId, request.body.orderIds),
  );
};
