"use client";

import * as Sentry from "@sentry/nextjs";
import posthog from "posthog-js";
import { useEffect } from "react";

/** Error que rompió hasta el layout raíz: se manda a Sentry (ADR 0061) y se ofrece recargar. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
    posthog.captureException(error);
  }, [error]);

  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
        <h1 style={{ fontSize: "1.25rem" }}>Algo salió mal</h1>
        <p>Recargá la página en unos segundos.</p>
      </body>
    </html>
  );
}
