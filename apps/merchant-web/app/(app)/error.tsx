"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <Alert variant="destructive">
      <AlertTitle>No se pudo cargar esta pantalla</AlertTitle>
      <AlertDescription className="grid gap-3">
        <p>Probá de nuevo en unos segundos. {error.digest && <code className="text-xs">({error.digest})</code>}</p>
        <div>
          <Button variant="outline" size="sm" onClick={reset}>
            Reintentar
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
