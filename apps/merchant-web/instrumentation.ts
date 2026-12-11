import { SeverityNumber } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import * as Sentry from "@sentry/nextjs";

const posthogToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim();
const posthogLogsConfigured = Boolean(posthogToken && posthogHost);

const posthogLoggerProvider = new LoggerProvider({
  resource: resourceFromAttributes({ "service.name": "pedilo-merchant-web" }),
  processors: posthogLogsConfigured
    ? [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: `${posthogHost!.replace(/\/+$/, "")}/i/v1/logs`,
            headers: {
              Authorization: `Bearer ${posthogToken}`,
              "Content-Type": "application/json",
            },
            timeoutMillis: 2000,
          }),
        }),
      ]
    : [],
});

const posthogLogger = posthogLoggerProvider.getLogger("pedilo-merchant-web.posthog");
let hasWarnedMissingPostHogLogsConfig = false;

export async function logPostHog(
  body: string,
  severityNumber: SeverityNumber,
  attributes: Record<string, string | number | boolean>,
) {
  if (!posthogLogsConfigured) return;

  posthogLogger.emit({ body, severityNumber, attributes });
  await posthogLoggerProvider.forceFlush().catch(() => {});
}

/** Carga Sentry y el exportador de logs en el servidor (ADR 0061). */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");

    if (!posthogLogsConfigured && process.env.NODE_ENV !== "production" && !hasWarnedMissingPostHogLogsConfig) {
      hasWarnedMissingPostHogLogsConfig = true;
      const missingVariable = posthogToken ? "NEXT_PUBLIC_POSTHOG_HOST" : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN";
      console.warn(
        `${missingVariable} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missingVariable} is configured`,
      );
    }
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

// Errores de Server Components, del proxy y de los route handlers.
export const onRequestError = Sentry.captureRequestError;
