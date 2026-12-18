import { buildApp } from "./app";
import { createLiveHub } from "./lib/live-events";
import { createTokenVerifier } from "./auth";
import { loadConfig } from "./config";
import { createDb } from "./db/client";
import { initAnalytics, shutdownAnalytics } from "./lib/analytics";
import { startIntervalWorker } from "./lib/interval-worker";
import { processEmailOutbox } from "./modules/notifications/email";
import { processOutbox } from "./modules/notifications/service";
import { createResendSender } from "./modules/notifications/resend-sender";
import { createExpoPushSender } from "./modules/notifications/expo-push-sender";
import { createWebPushSender } from "./modules/notifications/web-push-sender";
import { enforceBillingPauses } from "./modules/billing/merchant-debt";
import { closeSettlementWeek } from "./modules/billing/settlements";
import { purgeOldPrivatePhotos } from "./modules/claims/photo-retention";
import { escalateOverdueClaims } from "./modules/claims/service";
import { expireOffers, purgeStaleCourierLocations } from "./modules/deliveries/service";
import { expireOverdueOrders, expireUnpaidOrders } from "./modules/orders/service";
import { createMercadoPagoGateway } from "./modules/payments/gateway";
import { type PaymentsContext, processRefunds, reconcilePayments, renewSellerTokens } from "./modules/payments/service";
import { createSecretBox } from "./lib/secret-box";
import { deleteAuthUser } from "./lib/supabase-admin";
import { createSupabaseMasterCatalog } from "./modules/master-catalog/client";
import { createOpenAiMenuReader } from "./modules/menu-photo/openai-reader";
import { createPhotonPlaces } from "./modules/places/photon";

const config = loadConfig();
const { db, listen, close } = createDb(config.databaseUrl, config.dbPoolMax);
// Canal en vivo (SSE, ADR 0059): una conexión con LISTEN. Si la base no lo permite (p. ej. un
// pooler en modo transacción), las apps siguen consultando solas.
const live = await createLiveHub(listen).catch((err: unknown) => {
  console.warn("Sin actualizaciones en vivo: no se pudo escuchar el canal de Postgres.", err);
  return null;
});
const tokenVerifier = await createTokenVerifier(config);
initAnalytics(config.analytics);
const mp = config.mercadoPago;
const paymentsCtx: PaymentsContext | null = mp
  ? {
      gateway: createMercadoPagoGateway({ appId: mp.appId, clientSecret: mp.clientSecret, redirectUri: mp.redirectUri, testMode: mp.testMode }),
      box: createSecretBox(mp.encryptionKey),
      publicKey: mp.publicKey,
      notificationUrl: mp.notificationUrl,
      acceptTimeoutMs: config.orders.acceptTimeoutMs,
      platformAccessToken: mp.platformAccessToken,
      panelUrl: mp.panelUrl,
    }
  : null;
const masterCatalog = config.masterCatalog ? createSupabaseMasterCatalog(config.masterCatalog) : null;
const app = await buildApp({
  config,
  db,
  tokenVerifier,
  payments: paymentsCtx && mp ? { ctx: paymentsCtx, webhookSecret: mp.webhookSecret, panelUrl: mp.panelUrl } : null,
  masterCatalog: config.masterCatalog ? createSupabaseMasterCatalog(config.masterCatalog) : null,
  places: config.places ? createPhotonPlaces(config.places.photonUrl) : null,
  menuReader: config.openai ? createOpenAiMenuReader(config.openai) : null,
  live,
  accountDeletion: {
    authInSupabase: config.auth.mode === "supabase",
    deleteAuthUser: config.supabaseAdmin ? (userId) => deleteAuthUser(config.supabaseAdmin!, userId) : null,
  },
});
if (config.auth.mode === "supabase" && !config.supabaseAdmin) {
  app.log.warn("Sin SUPABASE_SECRET_KEY: los clientes no pueden eliminar su cuenta desde la app.");
}
if (!config.places) app.log.warn("Autocompletado de direcciones apagado (PHOTON_URL vacío): el campo queda libre.");
if (!config.masterCatalog) app.log.warn("Catálogo maestro sin configurar (CATALOGO_MAESTRO_SUPABASE_URL/_PUBLISHABLE_KEY): sin búsqueda en el catálogo.");
if (!config.openai) app.log.warn("Lectura de cartas apagada (sin OPENAI_API_KEY): «Cargar desde la carta» no aparece.");
if (!config.analytics) app.log.warn("PostHog sin configurar (POSTHOG_API_KEY): la API no manda eventos de analítica.");
if (!mp) app.log.warn("Mercado Pago sin configurar (MP_CLIENT_ID/MP_CLIENT_SECRET/MP_PUBLIC_KEY/MP_TOKEN_ENCRYPTION_KEY): sin pago con tarjeta.");
else app.log.info({ testMode: mp.testMode, webhook: mp.notificationUrl !== null }, "Mercado Pago habilitado");

if (config.auth.mode === "local") {
  app.log.warn("Auth en modo LOCAL: se aceptan tokens de `npm run dev:token`. Solo para desarrollo.");
}

// Workers dentro del proceso (ADR 0008/0009): el estado vive en la base, así que son durables.
const pushSender = config.push.vapid ? createWebPushSender(config.push.vapid) : null;
if (!pushSender) app.log.warn("Web Push sin configurar (VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY): los avisos push se omiten.");
const expoPushSender = config.expoPush.enabled ? createExpoPushSender({ accessToken: config.expoPush.accessToken }) : null;
const emailSender = config.email.resend ? createResendSender(config.email.resend) : null;
if (!emailSender) app.log.warn("Email sin configurar (RESEND_API_KEY/EMAIL_FROM): los emails al cliente se omiten.");
// WORKERS=off: una API local contra la base real no corre los workers (los corre la de producción:
// mandar avisos, pausar por mora o devolver pagos dos veces sería un problema).
const workersOff = process.env.WORKERS === "off";
if (workersOff) app.log.warn("WORKERS=off: sin workers en este proceso.");
const workers = workersOff ? [] : [
  startIntervalWorker({ name: "order-expiry", intervalMs: config.orders.expirySweepMs, log: app.log, run: () => expireOverdueOrders(db) }),
  startIntervalWorker({
    name: "push-outbox",
    intervalMs: config.push.outboxSweepMs,
    log: app.log,
    run: () => processOutbox(db, pushSender, new Date(), 50, expoPushSender),
  }),
  startIntervalWorker({
    name: "email-outbox",
    intervalMs: config.push.outboxSweepMs,
    log: app.log,
    run: () => processEmailOutbox(db, emailSender, { appUrl: config.email.customerAppUrl }),
  }),
  startIntervalWorker({ name: "unpaid-expiry", intervalMs: 60_000, log: app.log, run: () => expireUnpaidOrders(db) }),
  ...(paymentsCtx
    ? [
        startIntervalWorker({ name: "refunds", intervalMs: 30_000, log: app.log, run: () => processRefunds(db, paymentsCtx) }),
        startIntervalWorker({
          name: "payment-reconcile",
          intervalMs: 60_000,
          log: app.log,
          run: () => reconcilePayments(db, paymentsCtx, new Date(), (err, orderId) => app.log.warn({ err, orderId }, "no se pudo revisar el pago del pedido")),
        }),
        startIntervalWorker({ name: "mp-token-renewal", intervalMs: 6 * 60 * 60 * 1000, log: app.log, run: () => renewSellerTokens(db, paymentsCtx) }),
      ]
    : []),
  startIntervalWorker({ name: "offer-expiry", intervalMs: config.orders.expirySweepMs, log: app.log, run: () => expireOffers(db) }),
  // Ubicaciones de repartidores que dejaron de mandar (ADR 0022: retención limitada).
  startIntervalWorker({ name: "courier-locations", intervalMs: 5 * 60 * 1000, log: app.log, run: () => purgeStaleCourierLocations(db) }),
  // Reclamos sin respuesta del comercio a tiempo → Voyya (ADR 0019).
  startIntervalWorker({ name: "claim-escalation", intervalMs: 5 * 60 * 1000, log: app.log, run: () => escalateOverdueClaims(db) }),
  // Comprobantes de transferencia y fotos de reclamos: se guardan 60 días (ADR 0095).
  startIntervalWorker({ name: "private-photos", intervalMs: 6 * 60 * 60 * 1000, log: app.log, run: () => purgeOldPrivatePhotos(db) }),
  // Liquidación semanal (ADR 0013): idempotente, así que alcanza con intentarlo cada tanto.
  startIntervalWorker({
    name: "settlement-close",
    intervalMs: config.settlement.sweepMs,
    log: app.log,
    run: () => closeSettlementWeek(db, { config: config.settlement }),
  }),
  // Mora de los comercios (ADR 0068): pausa el día 10 y reactiva al pagar.
  // El catálogo maestro vive en un proyecto gratis de Supabase, que se pausa tras 7 días sin uso:
  // una búsqueda cada 30 horas lo mantiene prendido aunque ningún comercio cargue productos.
  ...(masterCatalog
    ? [
        startIntervalWorker({
          name: "master-catalog-keepalive",
          intervalMs: 30 * 60 * 60 * 1000,
          log: app.log,
          run: async () => {
            await masterCatalog.search("arroz", 1);
            return 0;
          },
        }),
      ]
    : []),
  startIntervalWorker({ name: "billing-pauses", intervalMs: 15 * 60 * 1000, log: app.log, run: () => enforceBillingPauses(db) }),
];

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "cerrando");
  await Promise.all(workers.map((w) => w.stop()));
  await app.close();
  await live?.close();
  await shutdownAnalytics();
  await close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: config.host, port: config.port });
  if (config.env !== "production") app.log.info(`Documentación: http://localhost:${config.port}/docs`);
} catch (err) {
  app.log.error(err);
  await close();
  process.exit(1);
}
