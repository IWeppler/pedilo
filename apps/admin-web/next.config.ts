import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // Fotos en almacenamiento local (ADR 0017): se sirven reenviando a la API.
  rewrites: async () => [
    { source: "/media/:path*", destination: `${process.env.API_URL ?? "http://localhost:4000"}/media/:path*` },
  ],
  // «Resultados» ahora es parte de Etapas (ADR 0093).
  redirects: async () => [{ source: "/interest", destination: "/stages", permanent: false }],
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Sentry (ADR 0061). Con SENTRY_AUTH_TOKEN en el build sube los source maps para que los errores
// de producción se lean con el código original; sin él, el build sigue igual.
export default withSentryConfig(nextConfig, {
  org: "voyya",
  project: "pedilo-admin-web",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,
  silent: !process.env.CI,
});
