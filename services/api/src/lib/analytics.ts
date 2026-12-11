import type { AnalyticsContext, AnalyticsEventName, AnalyticsEvents } from "@pedilo/domain";
import { PostHog } from "posthog-node";

/**
 * Analítica de producto desde la API (ADR 0062). Los eventos del servidor son los que la app no
 * puede asegurar: que el pedido llegó al comercio (con tarjeta, al aprobarse el pago), que se
 * entregó o que se cayó. Van con el id del cliente, así se unen al embudo de la app.
 *
 * Sin `POSTHOG_API_KEY` no se manda nada (tests y desarrollo). El envío es en segundo plano y en
 * lotes: `track` nunca espera la red ni falla el pedido.
 */
export interface AnalyticsSink {
  capture(event: { distinctId: string; event: string; properties: Record<string, unknown> }): void;
  shutdown(): Promise<void>;
}

let sink: AnalyticsSink | null = null;

export function initAnalytics(config: { apiKey: string; host: string } | null): void {
  sink = config ? new PostHog(config.apiKey, { host: config.host, flushAt: 20, flushInterval: 10_000, disableGeoip: true }) : null;
}

/** Para los tests: un sink en memoria. */
export function setAnalyticsSink(next: AnalyticsSink | null): void {
  sink = next;
}

export const analyticsEnabled = (): boolean => sink !== null;

export function track<E extends AnalyticsEventName>(distinctId: string, event: E, properties: AnalyticsEvents[E], app: AnalyticsContext["app"] = "api"): void {
  if (!sink) return;
  try {
    sink.capture({ distinctId, event, properties: { ...properties, app, $geoip_disable: true } });
  } catch {
    // La analítica nunca tumba un pedido.
  }
}

/** Manda lo que quedó en la cola antes de apagar el proceso. */
export async function shutdownAnalytics(): Promise<void> {
  await sink?.shutdown().catch(() => undefined);
}
