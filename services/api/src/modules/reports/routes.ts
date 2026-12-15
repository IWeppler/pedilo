import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";

import type { Db } from "../../db/client";
import { badRequest, errorResponses } from "../../lib/errors";
import { authOf, requireAdmin, requireAuth } from "../identity/auth-plugin";
import { getMerchantAccess } from "../merchants/service";
import { couriersReport } from "./couriers";
import { customersReport, operationsReport } from "./insights";
import { adminLiveBoard } from "./live";
import { merchantMarketingReport, merchantProductsReport, merchantSalesReport } from "./merchant";
import { addDays, daysBetween, localToday, salesReport } from "./sales";
import { merchantEarnings } from "./service";
import { trustReport } from "./trust";

const liveMerchantSchema = z.object({ id: z.uuid(), name: z.string(), phone: z.string().describe("Teléfono de contacto del comercio") });

const liveBoardSchema = z.object({
  generatedAt: z.string(),
  activeByStatus: z.array(z.object({ status: z.string(), count: z.number().int() })),
  waiting: z.array(
    z.object({
      orderId: z.uuid(),
      code: z.string(),
      merchant: liveMerchantSchema,
      totalMinor: z.number().int(),
      scheduledFor: z.string().nullable(),
      placedAt: z.string().describe("Cuándo llegó al comercio"),
      acceptDeadlineAt: z.string().nullable(),
      seenAt: z.string().nullable().describe("Cuándo lo vio el comercio; null si todavía no"),
      alert: z.boolean().describe("Nadie del comercio lo vio en 3 minutos"),
    }),
  ),
  alertCount: z.number().int(),
  blockedRefunds: z.array(
    z.object({
      paymentId: z.uuid(),
      orderId: z.uuid(),
      code: z.string(),
      merchant: liveMerchantSchema,
      status: z.string().describe("REFUND_BLOCKED o MANUAL_REVIEW"),
      amountMinor: z.number().int(),
      refundedMinor: z.number().int(),
      lastError: z.string().nullable(),
      updatedAt: z.string(),
    }),
  ),
  webhookErrors: z.array(
    z.object({ id: z.uuid(), topic: z.string(), dataId: z.string(), error: z.string().nullable(), createdAt: z.string() }),
  ),
});

const totalsSchema = z.object({
  orders: z.number().int().describe("Pedidos completados (entregados o retirados)"),
  salesMinor: z.number().int().describe("Total cobrado por esos pedidos: productos + envío"),
  deliveryFeesMinor: z.number().int().describe("Parte de las ventas que corresponde a envíos"),
  commissionMinor: z.number().int().describe("Comisión Pedilo del período (devengos y ajustes del ledger)"),
  refundsMinor: z.number().int().describe("Devuelto a clientes en reclamos"),
  netMinor: z.number().int().describe("Ventas − comisión − devoluciones"),
  averageTicketMinor: z.number().int().nullable(),
});

const earningsSchema = z.object({
  from: z.string().describe("Primer día del período (YYYY-MM-DD, zona horaria del comercio)"),
  to: z.string().describe("Último día del período (hoy)"),
  timeZone: z.string(),
  totals: totalsSchema,
  previous: totalsSchema.describe("Mismos totales en el período anterior de igual duración, para comparar"),
  salesByPaymentMethod: z.object({ CASH: z.number().int(), TRANSFER: z.number().int(), MERCADO_PAGO: z.number().int() }),
  days: z.array(
    z.object({
      date: z.string(),
      orders: z.number().int(),
      salesMinor: z.number().int(),
      commissionMinor: z.number().int(),
      refundsMinor: z.number().int(),
      netMinor: z.number().int(),
      cumulativeNetMinor: z.number().int().describe("Ganancia neta acumulada desde el primer día del período"),
    }),
  ),
});

const salesTotalsSchema = z.object({
  orders: z.number().int().describe("Pedidos completados (entregados o retirados)"),
  salesMinor: z.number().int().describe("Suma de los subtotales: productos, sin envío ni tarifa de servicio"),
  averageTicketMinor: z.number().int().nullable().describe("Ventas / pedidos; null sin pedidos"),
});

const placementSchema = z.object({
  impressions: z.number().int(),
  clicks: z.number().int(),
  ctr: z.number().nullable(),
  orders: z.number().int().describe("Pedidos completados que llegaron desde acá (ADR 0050)"),
  salesMinor: z.number().int(),
  conversion: z.number().nullable().describe("Pedidos / clics (0–1)"),
  items: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      merchantName: z.string(),
      impressions: z.number().int(),
      clicks: z.number().int(),
      ctr: z.number().nullable().describe("Clics / impresiones (0–1)"),
      orders: z.number().int(),
      salesMinor: z.number().int(),
      conversion: z.number().nullable().describe("Pedidos / clics (0–1)"),
    }),
  ),
});

const salesReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  timeZone: z.string(),
  totals: salesTotalsSchema,
  previous: salesTotalsSchema.extend({ from: z.string(), to: z.string() }).describe("Período anterior de igual duración"),
  byCategory: z.array(salesTotalsSchema.extend({ categoryId: z.uuid(), name: z.string(), merchants: z.number().int() })),
  byMerchant: z.array(salesTotalsSchema.extend({ merchantId: z.uuid(), name: z.string(), categoryName: z.string() })),
  banners: placementSchema.describe("Banners publicitarios (ADR 0048)"),
  offers: placementSchema.describe("Ofertas de los comercios en la home (ADR 0030)"),
});

const merchantRangeQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });

const moneyCount = { orders: z.number().int(), salesMinor: z.number().int() };

const merchantSalesSchema = z.object({
  from: z.string(),
  to: z.string(),
  totals: salesTotalsSchema,
  previous: salesTotalsSchema.extend({ from: z.string(), to: z.string() }).describe("Período anterior de igual duración"),
  days: z.array(z.object({ date: z.string(), ...moneyCount })),
  byPaymentMethod: z.array(z.object({ method: z.enum(["CASH", "TRANSFER", "MERCADO_PAGO"]), ...moneyCount })),
  byFulfillment: z.array(z.object({ type: z.enum(["DELIVERY", "PICKUP"]), ...moneyCount })),
  lost: z
    .object({ rejected: z.number().int(), cancelled: z.number().int(), expired: z.number().int(), placed: z.number().int() })
    .describe("Pedidos que llegaron en el período (fechados al llegar) y no se completaron"),
});

const merchantProductsSchema = z.object({
  from: z.string(),
  to: z.string(),
  products: z.array(
    z.object({
      productId: z.uuid().nullable().describe("null si ya no está en el catálogo"),
      name: z.string(),
      section: z.string().nullable(),
      units: z.number().int(),
      salesMinor: z.number().int(),
      orders: z.number().int(),
    }),
  ),
  sections: z.array(z.object({ name: z.string(), units: z.number().int(), salesMinor: z.number().int() })),
  unsold: z.array(z.object({ productId: z.uuid(), name: z.string(), section: z.string().nullable() })),
  trend: z.object({
    weeks: z.array(z.string()).describe("Lunes de cada semana"),
    products: z.array(z.object({ productId: z.uuid().nullable(), name: z.string(), units: z.array(z.number().int()) })),
  }),
});

const rangeQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), cityId: z.uuid().optional() });

const rate = z.number().nullable().describe("Proporción 0–1; null sin base");
const countsSchema = z.object({ customers: z.number().int(), orders: z.number().int() });

const customersReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  activeCustomers: z.number().int().describe("Clientes con al menos un pedido completado en el período"),
  newCustomers: z.number().int().describe("Su primer pedido completado cayó en el período"),
  returningCustomers: z.number().int().describe("Ya habían comprado antes del período"),
  repeatCustomers: z.number().int().describe("Compraron dos veces o más dentro del período"),
  oneTimeCustomers: z.number().int().describe("Clientes nuevos del período que, hasta hoy, no volvieron a comprar"),
  orders: z.number().int(),
  ordersPerCustomer: z.number().nullable(),
  medianDaysBetweenOrders: z.number().nullable().describe("Mediana de días entre dos pedidos seguidos del mismo cliente"),
  registered: countsSchema,
  guests: countsSchema,
  frequency: z.array(z.object({ label: z.string(), customers: z.number().int() })),
  months: z.array(z.object({ month: z.string(), newCustomers: z.number().int(), activeCustomers: z.number().int(), orders: z.number().int() })),
  cohorts: z.array(
    z.object({
      month: z.string(),
      customers: z.number().int(),
      retention: z.array(z.object({ days: z.number().int(), eligible: z.number().int(), rate })),
    }),
  ),
  heatmap: z.array(z.object({ weekday: z.number().int().describe("1 = lunes … 7 = domingo"), hour: z.number().int(), orders: z.number().int() })),
  byCategory: z.array(z.object({ name: z.string(), customers: z.number().int(), orders: z.number().int(), ordersPerCustomer: z.number() })),
});

const durationsSchema = z.object({ median: z.number().nullable(), p90: z.number().nullable(), count: z.number().int() });

const operationsReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  outcomes: z.object({
    placed: z.number().int(),
    accepted: z.number().int(),
    completed: z.number().int(),
    rejected: z.number().int(),
    cancelled: z.number().int(),
    expired: z.number().int(),
    deliveryFailed: z.number().int(),
    inProgress: z.number().int(),
  }),
  times: z.object({
    acceptance: durationsSchema,
    preparation: durationsSchema,
    delivery: durationsSchema.describe("De listo a entregado"),
    waitForCourier: durationsSchema.describe("De listo a retirado por el repartidor (envíos por la app)"),
    trip: durationsSchema.describe("De retirado a entregado (envíos por la app)"),
    total: durationsSchema,
  }),
  claims: z.object({ orders: z.number().int(), rate }),
  ratings: z.object({ count: z.number().int(), average: z.number().nullable() }),
  bySchedule: z.array(
    z.object({
      kind: z.enum(["IMMEDIATE", "SCHEDULED"]),
      placed: z.number().int(),
      completed: z.number().int(),
      cancelledOrRejected: z.number().int(),
      averageTicketMinor: z.number().int().nullable(),
    }),
  ),
  byMerchant: z.array(
    z.object({
      merchantId: z.uuid(),
      name: z.string(),
      placed: z.number().int(),
      acceptanceRate: rate,
      lostRate: rate.describe("Rechazados + cancelados + vencidos, sobre los que llegaron"),
      expired: z.number().int(),
      medianAcceptanceMinutes: z.number().nullable(),
      medianPreparationMinutes: z.number().nullable(),
      medianTotalMinutes: z.number().nullable().describe("De pedido a completado, en inmediatos"),
      medianWaitForCourierMinutes: z.number().nullable().describe("De listo a retirado por el repartidor, en inmediatos"),
      claims: z.number().int(),
      averageRating: z.number().nullable(),
    }),
  ),
});

const merchantMarketingSchema = z.object({
  from: z.string(),
  to: z.string(),
  banners: placementSchema,
  offers: placementSchema,
  promotions: z.object({
    merchantDiscountMinor: z.number().int().describe("Descuentos que pagó el comercio"),
    platformDiscountMinor: z.number().int().describe("Descuentos que pagó Pedilo (crédito en la liquidación)"),
    couponOrders: z.number().int(),
    couponSalesMinor: z.number().int(),
    items: z.array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        paidBy: z.enum(["MERCHANT", "PEDILO"]),
        coupon: z.string().nullable(),
        uses: z.number().int(),
        salesMinor: z.number().int(),
        discountMinor: z.number().int(),
      }),
    ),
  }),
});

const couriersReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  totals: z.object({
    accepted: z.number().int(),
    delivered: z.number().int(),
    failed: z.number().int(),
    cancelled: z.number().int().describe("Aceptados que el repartidor soltó después"),
    declined: z.number().int().describe("Ofertas rechazadas"),
    activeCouriers: z.number().int(),
  }),
  times: z.object({
    offerToAccept: durationsSchema.describe("De publicada la oferta a aceptada"),
    toPickup: durationsSchema.describe("De aceptada a retirada en el comercio"),
    trip: durationsSchema.describe("De retirada a entregada"),
  }),
  rating: z.object({ count: z.number().int(), average: z.number().nullable() }),
  byCourier: z.array(
    z.object({
      courierId: z.uuid(),
      name: z.string(),
      accepted: z.number().int(),
      delivered: z.number().int(),
      failed: z.number().int(),
      cancelled: z.number().int(),
      declined: z.number().int(),
      cancelRate: rate,
      medianToPickupMinutes: z.number().nullable(),
      medianTripMinutes: z.number().nullable(),
      rating: z.object({ count: z.number().int(), average: z.number().nullable() }),
    }),
  ),
});

const trustCustomerSchema = z.object({ id: z.string().describe("Id del usuario, o `tel:` + teléfono sin cuenta"), name: z.string(), phone: z.string() });

const trustReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  chat: z.object({
    messages: z.number().int(),
    hidden: z.number().int().describe("Mensajes en los que se tapó un teléfono, un mail o un link"),
    senders: z.array(
      z.object({
        kind: z.enum(["CUSTOMER", "MERCHANT", "COURIER"]),
        id: z.string(),
        name: z.string(),
        detail: z.string().nullable().describe("Teléfono del cliente"),
        hidden: z.number().int(),
        messages: z.number().int(),
        orders: z.number().int().describe("Pedidos con al menos un mensaje tapado"),
        contactKinds: z
          .object({ PHONE: z.number().int(), EMAIL: z.number().int(), LINK: z.number().int(), HANDLE: z.number().int() })
          .describe("Mensajes por tipo de dato tapado; nunca el dato (ADR 0077)"),
      }),
    ),
  }),
  quietRegulars: z.array(
    z.object({
      customer: trustCustomerSchema,
      merchant: z.object({ id: z.uuid(), name: z.string() }),
      previousOrders: z.number().int().describe("Pedidos completados en los 60 días anteriores al período"),
      lastOrderAt: z.string(),
      orderedElsewhere: z.boolean().describe("Pidió en otros comercios durante el período"),
      hiddenMessages: z.number().int().describe("Mensajes tapados entre los dos, en toda la historia"),
    }),
  ),
  sharedPromotions: z.array(
    z.object({
      signal: z.enum(["PHONE", "ADDRESS"]),
      value: z.string(),
      accounts: z.number().int(),
      orders: z.number().int(),
      discountMinor: z.number().int(),
      promotions: z.array(z.string()),
    }),
  ),
  payments: z.object({
    chargebacks: z.array(
      z.object({
        paymentId: z.uuid(),
        orderId: z.uuid(),
        code: z.string(),
        merchant: z.string(),
        customer: z.string(),
        amountMinor: z.number().int(),
        at: z.string(),
      }),
    ),
    repeatedRejections: z.array(
      z.object({ customer: trustCustomerSchema, attempts: z.number().int(), orders: z.number().int(), lastAt: z.string() }),
    ),
  }),
});

export const reportRoutes: FastifyPluginAsyncZod<{ db: Db; timeZone: string }> = async (app, { db, timeZone }) => {
  app.get(
    "/merchants/:merchantId/reports/earnings",
    {
      onRequest: requireAuth,
      schema: {
        tags: ["reports"],
        summary: "Ganancias del comercio por día y acumuladas",
        description:
          "Ventas de pedidos completados, comisión Pedilo y devoluciones por reclamos, día por día en la zona horaria de la liquidación. Incluye los totales del período anterior para comparar.",
        security: [{ bearerAuth: [] }],
        params: z.object({ merchantId: z.uuid() }),
        querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
        response: { 200: earningsSchema, ...errorResponses },
      },
    },
    (request) =>
      merchantEarnings(db, request.params.merchantId, authOf(request).userId, { days: request.query.days, timeZone }),
  );

  app.get(
    "/admin/reports/sales",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["reports"],
        summary: "Métricas de ventas: totales, por rubro, por comercio y banners",
        description:
          "Pedidos completados entre `from` y `to` (inclusive, zona horaria de la liquidación). Ventas y ticket promedio sobre el subtotal. Sin fechas: los últimos 30 días. Máximo 366 días.",
        security: [{ bearerAuth: [] }],
        querystring: rangeQuery,
        response: { 200: salesReportSchema, ...errorResponses },
      },
    },
    (request) => salesReport(db, range(request.query)),
  );

  app.get(
    "/admin/reports/customers",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["reports"],
        summary: "Métricas de clientes: nuevos, recurrentes, retención, frecuencia y horarios",
        description:
          "Sobre pedidos completados, fechados el día en que se completaron. Un cliente es el usuario con cuenta (los invitados se agrupan por teléfono). Retención por cohorte mensual del primer pedido: de los clientes cuyo primer pedido ya tiene 30/60/90 días, qué parte volvió a comprar dentro de ese plazo.",
        security: [{ bearerAuth: [] }],
        querystring: rangeQuery,
        response: { 200: customersReportSchema, ...errorResponses },
      },
    },
    (request) => customersReport(db, range(request.query)),
  );

  app.get(
    "/admin/reports/operations",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["reports"],
        summary: "Métricas de operación: resultados de los pedidos, tiempos, reclamos y calificaciones",
        description:
          "Sobre los pedidos que llegaron al comercio en el período (fechados al llegar), terminen como terminen. Tiempos en minutos, de los pedidos inmediatos salvo la aceptación.",
        security: [{ bearerAuth: [] }],
        querystring: rangeQuery,
        response: { 200: operationsReportSchema, ...errorResponses },
      },
    },
    (request) => operationsReport(db, range(request.query)),
  );

  app.get(
    "/admin/reports/couriers",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["reports"],
        summary: "Métricas de los repartidores: envíos, cancelaciones, tiempos y calificaciones",
        description:
          "Cada hecho se fecha el día en que pasó (aceptación, cancelación, entrega). Tiempos en minutos, de los envíos entregados en el período. Calificaciones del cliente y del comercio al repartidor.",
        security: [{ bearerAuth: [] }],
        querystring: rangeQuery,
        response: { 200: couriersReportSchema, ...errorResponses },
      },
    },
    (request) => couriersReport(db, range(request.query)),
  );

  app.get(
    "/admin/reports/trust",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["reports"],
        summary: "Señales para revisar: datos de contacto en el chat, clientes que dejaron de pedir, promos con varias cuentas y pagos",
        description:
          "No acusan a nadie: ordenan dónde mirar (ADR 0076). Listas de hasta 50 filas, de la señal más fuerte a la más débil.",
        security: [{ bearerAuth: [] }],
        querystring: rangeQuery,
        response: { 200: trustReportSchema, ...errorResponses },
      },
    },
    (request) => trustReport(db, range(request.query)),
  );

  app.get(
    "/admin/live",
    {
      onRequest: requireAdmin,
      schema: {
        tags: ["reports"],
        summary: "Pedidos en vivo y alertas",
        description:
          "Pedidos en curso por estado, pedidos esperando al comercio (`alert`: nadie del comercio lo vio en 3 minutos; llamar al comercio), " +
          "reembolsos bloqueados o en revisión manual y webhooks de Mercado Pago con error o trabados. Liviano: el panel lo consulta cada pocos segundos (ADR 0060).",
        security: [{ bearerAuth: [] }],
        response: { 200: liveBoardSchema, ...errorResponses },
      },
    },
    () => adminLiveBoard(db),
  );

  /** Período del reporte: sin fechas, los últimos 30 días hasta hoy. */
  function range(query: z.infer<typeof rangeQuery>) {
    const to = query.to ?? localToday(timeZone);
    const from = query.from ?? addDays(to, -29);
    const span = daysBetween(from, to);
    if (span < 0) throw badRequest("La fecha de inicio es posterior a la de fin");
    if (span > 365) throw badRequest("El período no puede pasar de 366 días");
    return { from, to, cityId: query.cityId, timeZone };
  }

  // --- Panel de comercios: solo los miembros del comercio (404 si no lo es) ---

  const merchantRange = async (request: { params: { merchantId: string }; query: z.infer<typeof merchantRangeQuery> }, userId: string) => {
    await getMerchantAccess(db, request.params.merchantId, userId);
    return { ...range(request.query), merchantId: request.params.merchantId };
  };
  const merchantSchema = (summary: string, description: string, response: z.ZodType) => ({
    onRequest: requireAuth,
    schema: {
      tags: ["reports"],
      summary,
      description: `${description} Pedidos completados, fechados el día en que se completaron; ventas sobre el subtotal. Sin fechas: los últimos 30 días.`,
      security: [{ bearerAuth: [] }],
      params: z.object({ merchantId: z.uuid() }),
      querystring: merchantRangeQuery,
      response: { 200: response, ...errorResponses },
    },
  });

  app.get(
    "/merchants/:merchantId/reports/sales",
    merchantSchema("Ventas del comercio", "Por día, medio de pago y forma de entrega, con el período anterior y los pedidos perdidos.", merchantSalesSchema),
    async (request) => merchantSalesReport(db, await merchantRange(request, authOf(request).userId)),
  );

  app.get(
    "/merchants/:merchantId/reports/products",
    merchantSchema("Productos del comercio", "Unidades y facturación por producto y sección, los que no se vendieron y la evolución semanal de los 5 que más facturaron.", merchantProductsSchema),
    async (request) => merchantProductsReport(db, await merchantRange(request, authOf(request).userId)),
  );

  app.get(
    "/merchants/:merchantId/reports/customers",
    merchantSchema("Clientes del comercio", "Nuevos, recurrentes, retención, frecuencia y días y horarios. Solo cantidades, sin datos de los clientes.", customersReportSchema),
    async (request) => customersReport(db, await merchantRange(request, authOf(request).userId)),
  );

  app.get(
    "/merchants/:merchantId/reports/marketing",
    merchantSchema("Publicidad y promociones del comercio", "Banners y ofertas de la home (impresiones, clics, pedidos atribuidos) y uso de cada promoción.", merchantMarketingSchema),
    async (request) => merchantMarketingReport(db, await merchantRange(request, authOf(request).userId)),
  );

  app.get(
    "/merchants/:merchantId/reports/quality",
    merchantSchema("Calidad del servicio del comercio", "Pedidos aceptados, perdidos y vencidos, tiempos, reclamos y calificaciones, sobre los pedidos que llegaron en el período.", operationsReportSchema),
    async (request) => operationsReport(db, await merchantRange(request, authOf(request).userId)),
  );
};
