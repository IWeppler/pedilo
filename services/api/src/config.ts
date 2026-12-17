import { z } from "zod";

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().default("0.0.0.0"),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL es obligatoria"),
    /** Conexiones abiertas por proceso. Bajo en Supabase para no agotar el pooler («max clients reached»). */
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    SUPABASE_URL: z.url().optional(),
    DEV_KEYS_DIR: z.string().default(".dev-keys"),
    /** Firma de los tokens de seguimiento de pedidos (ADR 0007). Obligatorio en producción. */
    ORDER_TOKEN_SECRET: z.string().min(16).optional(),
    /** Minutos que tiene el comercio para aceptar un pedido antes de que venza solo (SPEC §7.1). */
    ORDER_ACCEPT_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(240).default(15),
    /** Cada cuántos segundos el worker busca pedidos vencidos. 0 lo desactiva (p. ej. si corre en otro proceso). */
    ORDER_EXPIRY_SWEEP_SECONDS: z.coerce.number().int().min(0).max(3600).default(30),
    /** Web Push (ADR 0009). Sin las dos claves, los avisos quedan en la outbox como SKIPPED. Generar con `npm run push:keys`. */
    VAPID_PUBLIC_KEY: z.string().min(20).optional(),
    VAPID_PRIVATE_KEY: z.string().min(20).optional(),
    /** Contacto para los servicios de push: `mailto:...` o una URL https. */
    VAPID_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/, "Debe empezar con mailto: o https://").optional(),
    /** Cada cuántos segundos se envían los avisos pendientes. 0 apaga el worker. */
    PUSH_OUTBOX_SWEEP_SECONDS: z.coerce.number().int().min(0).max(3600).default(5),
    /**
     * Detrás de un proxy/balanceador: cuántos saltos confiar para leer la IP real (x-forwarded-for).
     * 0 = no confiar (conexión directa). Sin esto, el límite por IP vería la IP del proxy.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    /** Pedidos nuevos por IP cada 10 minutos (ADR 0010). 0 lo desactiva. */
    ORDER_RATE_LIMIT_PER_CUSTOMER: z.coerce.number().int().min(0).max(1000).default(6),
    /** Pedidos en curso a la vez por teléfono en un mismo comercio. 0 lo desactiva. */
    ORDER_MAX_ACTIVE_PER_PHONE: z.coerce.number().int().min(0).max(100).default(3),
    /** Pedidos por teléfono en 24 h, en todos los comercios. 0 lo desactiva. */
    ORDER_MAX_DAILY_PER_PHONE: z.coerce.number().int().min(0).max(1000).default(12),
    /** Liquidación semanal (ADR 0013): zona del corte de los lunes 08:00. */
    SETTLEMENT_TIMEZONE: z.string().default("America/Argentina/Buenos_Aires"),
    /** Días desde el corte hasta el vencimiento de cada liquidación. */
    SETTLEMENT_DUE_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    /** Cada cuántos minutos el worker intenta cerrar la semana. 0 lo apaga. */
    SETTLEMENT_SWEEP_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
    /** Fotos (ADR 0017): disco local en desarrollo, Supabase Storage en producción. */
    MEDIA_STORAGE: z.enum(["local", "supabase"]).default("local"),
    MEDIA_LOCAL_DIR: z.string().default(".media"),
    /** Clave secreta de Supabase (solo servidor) y bucket público para las fotos. */
    SUPABASE_SECRET_KEY: z.string().min(20).optional(),
    SUPABASE_STORAGE_BUCKET: z.string().min(1).default("media"),
    /** Avisos al cliente por Expo Push (ADR 0020). El token de acceso es opcional. */
    EXPO_PUSH_ENABLED: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    EXPO_ACCESS_TOKEN: z.string().min(10).optional(),
    /**
     * Emails al cliente (ADR 0032) por Resend. Sin RESEND_API_KEY quedan en la outbox como SKIPPED.
     * EMAIL_FROM tiene que ser de un dominio verificado en Resend, p. ej. `Voyya <avisos@tu-dominio>`.
     */
    RESEND_API_KEY: z.string().min(10).optional(),
    EMAIL_FROM: z.string().min(3).optional(),
    EMAIL_REPLY_TO: z.email().optional(),
    /**
     * Analítica de producto (ADR 0062). Sin POSTHOG_API_KEY la API no manda eventos. La clave es la
     * del proyecto («phc_…»), la misma que usan las apps: es pública, solo sirve para mandar eventos.
     */
    POSTHOG_API_KEY: z.string().min(10).optional(),
    POSTHOG_HOST: z.url().default("https://us.i.posthog.com"),
    /** URL pública de la app del cliente (web): el email lleva un botón a `/order/{id}`. Sin esto, sin botón. */
    CUSTOMER_APP_URL: z.url().optional(),
    /**
     * Mercado Pago (ADR 0021). Sin MP_CLIENT_ID/MP_CLIENT_SECRET/MP_PUBLIC_KEY/MP_TOKEN_ENCRYPTION_KEY
     * los pagos con tarjeta quedan apagados (el resto funciona igual).
     */
    /** Client ID de la app de Voyya (el mismo número que el App ID del panel). */
    MP_CLIENT_ID: z.string().min(3).optional(),
    MP_CLIENT_SECRET: z.string().min(8).optional(),
    MP_PUBLIC_KEY: z.string().min(8).optional(),
    MP_OAUTH_REDIRECT_URI: z.url().default("http://localhost:4000/v1/payments/mercadopago/oauth/callback"),
    /** 32 bytes en base64 (`openssl rand -base64 32`): cifra los tokens de los comercios. */
    MP_TOKEN_ENCRYPTION_KEY: z.string().min(40).optional(),
    MP_WEBHOOK_SECRET: z.string().min(8).optional(),
    /** Access token de la cuenta de Voyya (la dueña de la app): cobra la cuota y los cargos a los comercios (ADR 0068). */
    MP_PLATFORM_ACCESS_TOKEN: z.string().min(8).optional(),
    /** Tokens de prueba del comercio conectado (cuentas de prueba). Apagarlo solo en producción. */
    MP_TEST_MODE: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
    /** URL pública de la API (https) para el webhook. Sin esto, el estado se confirma consultando. */
    API_PUBLIC_URL: z.url().optional(),
    /** A dónde vuelve el comercio después de conectar Mercado Pago. */
    MERCHANT_PANEL_URL: z.url().default("http://localhost:3000"),
    // 8081/8082: Expo en modo web durante el desarrollo.
    /**
     * Catálogo maestro (ADR 0042): proyecto de Supabase aparte, leído por RPC con la clave publishable.
     * Sin las dos, la búsqueda en el catálogo queda apagada.
     */
    CATALOGO_MAESTRO_SUPABASE_URL: z.url().optional(),
    /** Autocompletado de direcciones con OpenStreetMap (ADR 0069). Vacío = el campo queda libre. */
    PHOTON_URL: z.union([z.url(), z.literal("")]).default("https://photon.komoot.io"),
    // Google Places (comentado hasta probarlo, ver modules/places/google.ts):
    // GOOGLE_PLACES_API_KEY: z.string().min(10).optional(),
    CATALOGO_MAESTRO_SUPABASE_PUBLISHABLE_KEY: z.string().min(20).optional(),
    /** Lectura de la carta con IA (ADR 0075). Sin la clave, «Cargar desde la carta» no aparece. */
    OPENAI_API_KEY: z.string().min(10).optional(),
    CORS_ORIGINS: z.string().default("http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:8081,http://localhost:8082"),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production" && !env.SUPABASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_URL"],
        message: "En producción SUPABASE_URL es obligatoria: los tokens locales de desarrollo están prohibidos",
      });
    }
    if (Boolean(env.VAPID_PUBLIC_KEY) !== Boolean(env.VAPID_PRIVATE_KEY)) {
      ctx.addIssue({ code: "custom", path: ["VAPID_PRIVATE_KEY"], message: "VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY van juntas" });
    }
    if (env.NODE_ENV === "production" && env.VAPID_PUBLIC_KEY && !env.VAPID_SUBJECT) {
      ctx.addIssue({ code: "custom", path: ["VAPID_SUBJECT"], message: "En producción VAPID_SUBJECT es obligatorio" });
    }
    if (env.RESEND_API_KEY && !env.EMAIL_FROM) {
      ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "Con RESEND_API_KEY, EMAIL_FROM es obligatorio" });
    }
    if (env.MEDIA_STORAGE === "supabase" && (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)) {
      ctx.addIssue({ code: "custom", path: ["SUPABASE_SECRET_KEY"], message: "MEDIA_STORAGE=supabase necesita SUPABASE_URL y SUPABASE_SECRET_KEY" });
    }
    if (env.NODE_ENV === "production" && env.MEDIA_STORAGE === "local") {
      ctx.addIssue({ code: "custom", path: ["MEDIA_STORAGE"], message: "En producción las fotos van a Supabase Storage (MEDIA_STORAGE=supabase)" });
    }
    if (env.NODE_ENV === "production" && !env.ORDER_TOKEN_SECRET) {
      ctx.addIssue({ code: "custom", path: ["ORDER_TOKEN_SECRET"], message: "En producción ORDER_TOKEN_SECRET es obligatorio" });
    }
  });

export interface Config {
  env: "development" | "test" | "production";
  host: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  dbPoolMax: number;
  auth: { mode: "supabase"; supabaseUrl: string } | { mode: "local"; devKeysDir: string };
  corsOrigins: string[];
  orderTokenSecret: string;
  orders: { acceptTimeoutMs: number; expirySweepMs: number };
  push: { vapid: { publicKey: string; privateKey: string; subject: string } | null; outboxSweepMs: number };
  trustProxyHops: number;
  limits: OrderLimits;
  /** Recordar unos segundos las respuestas públicas y al usuario (ADR 0095). Apagado en desarrollo: los cambios se ven al momento. */
  shortCache: boolean;
  settlement: { timeZone: string; dueDays: number; sweepMs: number };
  expoPush: { enabled: boolean; accessToken?: string | undefined };
  email: { resend: { apiKey: string; from: string; replyTo?: string | undefined } | null; customerAppUrl: string | null };
  mercadoPago: {
    appId: string;
    clientSecret: string;
    publicKey: string;
    redirectUri: string;
    encryptionKey: string;
    webhookSecret: string | null;
    testMode: boolean;
    notificationUrl: string | null;
    panelUrl: string;
    /** Sin él no hay link de pago para los comercios: el admin registra los pagos a mano. */
    platformAccessToken: string | null;
  } | null;
  media: { driver: "local"; dir: string } | { driver: "supabase"; url: string; secretKey: string; bucket: string };
  /** Administración de Supabase Auth (borrar usuarios): con SUPABASE_URL y SUPABASE_SECRET_KEY. */
  /** PostHog (ADR 0062). null = sin analítica. */
  analytics: { apiKey: string; host: string } | null;
  supabaseAdmin: { url: string; secretKey: string } | null;
  /** Catálogo maestro (ADR 0042). */
  masterCatalog: { url: string; key: string } | null;
  /** Autocompletado de direcciones (ADR 0069). null = el campo queda libre. */
  places: { photonUrl: string } | null;
  /** Lectura de la carta (ADR 0075). null = apagada. */
  openai: { apiKey: string } | null;
}

/** Límites anti-abuso de pedidos anónimos (ADR 0010). 0 = desactivado. */
export interface OrderLimits {
  perCustomerPer10Min: number;
  maxActivePerPhone: number;
  maxDailyPerPhone: number;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  // Una variable de Mercado Pago u OpenAI vacía en .env (p. ej. el secreto que falta cargar) cuenta como ausente.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([k, v]) => !((k.startsWith("MP_") || k === "OPENAI_API_KEY") && v?.trim() === "")));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Configuración inválida:\n${issues}`);
  }
  const env = parsed.data;
  return {
    env: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    databaseUrl: env.DATABASE_URL,
    dbPoolMax: env.DB_POOL_MAX,
    auth: env.SUPABASE_URL
      ? { mode: "supabase", supabaseUrl: env.SUPABASE_URL.replace(/\/+$/, "") }
      : { mode: "local", devKeysDir: env.DEV_KEYS_DIR },
    orderTokenSecret: env.ORDER_TOKEN_SECRET ?? "dev-only-order-token-secret",
    orders: {
      acceptTimeoutMs: env.ORDER_ACCEPT_TIMEOUT_MINUTES * 60 * 1000,
      expirySweepMs: env.ORDER_EXPIRY_SWEEP_SECONDS * 1000,
    },
    push: {
      vapid:
        env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
          ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT ?? "mailto:dev@localhost" }
          : null,
      outboxSweepMs: env.PUSH_OUTBOX_SWEEP_SECONDS * 1000,
    },
    trustProxyHops: env.TRUST_PROXY_HOPS,
    shortCache: env.NODE_ENV === "production",
    limits: {
      perCustomerPer10Min: env.ORDER_RATE_LIMIT_PER_CUSTOMER,
      maxActivePerPhone: env.ORDER_MAX_ACTIVE_PER_PHONE,
      maxDailyPerPhone: env.ORDER_MAX_DAILY_PER_PHONE,
    },
    settlement: {
      timeZone: env.SETTLEMENT_TIMEZONE,
      dueDays: env.SETTLEMENT_DUE_DAYS,
      sweepMs: env.SETTLEMENT_SWEEP_MINUTES * 60 * 1000,
    },
    mercadoPago:
      env.MP_CLIENT_ID && env.MP_CLIENT_SECRET && env.MP_PUBLIC_KEY && env.MP_TOKEN_ENCRYPTION_KEY
        ? {
            appId: env.MP_CLIENT_ID,
            clientSecret: env.MP_CLIENT_SECRET,
            publicKey: env.MP_PUBLIC_KEY,
            redirectUri: env.MP_OAUTH_REDIRECT_URI,
            encryptionKey: env.MP_TOKEN_ENCRYPTION_KEY,
            webhookSecret: env.MP_WEBHOOK_SECRET ?? null,
            testMode: env.MP_TEST_MODE,
            // Mercado Pago exige https para notification_url.
            notificationUrl: env.API_PUBLIC_URL?.startsWith("https://") ? `${env.API_PUBLIC_URL.replace(/\/+$/, "")}/v1/webhooks/mercadopago` : null,
            panelUrl: env.MERCHANT_PANEL_URL.replace(/\/+$/, ""),
            platformAccessToken: env.MP_PLATFORM_ACCESS_TOKEN ?? null,
          }
        : null,
    expoPush: { enabled: env.EXPO_PUSH_ENABLED, ...(env.EXPO_ACCESS_TOKEN && { accessToken: env.EXPO_ACCESS_TOKEN }) },
    email: {
      resend:
        env.RESEND_API_KEY && env.EMAIL_FROM
          ? { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM, ...(env.EMAIL_REPLY_TO && { replyTo: env.EMAIL_REPLY_TO }) }
          : null,
      customerAppUrl: env.CUSTOMER_APP_URL?.replace(/\/+$/, "") ?? null,
    },
    media:
      env.MEDIA_STORAGE === "supabase"
        ? { driver: "supabase", url: env.SUPABASE_URL!.replace(/\/+$/, ""), secretKey: env.SUPABASE_SECRET_KEY!, bucket: env.SUPABASE_STORAGE_BUCKET }
        : { driver: "local", dir: env.MEDIA_LOCAL_DIR },
    analytics: env.POSTHOG_API_KEY ? { apiKey: env.POSTHOG_API_KEY, host: env.POSTHOG_HOST.replace(/\/+$/, "") } : null,
    supabaseAdmin:
      env.SUPABASE_URL && env.SUPABASE_SECRET_KEY ? { url: env.SUPABASE_URL.replace(/\/+$/, ""), secretKey: env.SUPABASE_SECRET_KEY } : null,
    masterCatalog:
      env.CATALOGO_MAESTRO_SUPABASE_URL && env.CATALOGO_MAESTRO_SUPABASE_PUBLISHABLE_KEY
        ? { url: env.CATALOGO_MAESTRO_SUPABASE_URL.replace(/\/+$/, ""), key: env.CATALOGO_MAESTRO_SUPABASE_PUBLISHABLE_KEY }
        : null,
    places: env.PHOTON_URL ? { photonUrl: env.PHOTON_URL.replace(/\/+$/, "") } : null,
    openai: env.OPENAI_API_KEY ? { apiKey: env.OPENAI_API_KEY } : null,
    corsOrigins: env.CORS_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean),
  };
}
