"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

const RETRY_MS = 10_000;

export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  // Se recupera sola: cada unos segundos, y apenas vuelve internet. El tablero no puede quedar caído
  // hasta que alguien lo mire.
  useEffect(() => {
    const onOnline = () => retry();
    const timer = window.setInterval(() => navigator.onLine && retry(), RETRY_MS);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [retry]);

  return (
    <Alert variant="destructive">
      <AlertTitle>No se pudo cargar esta pantalla</AlertTitle>
      <AlertDescription className="grid gap-3">
        <p>Estamos probando de nuevo.</p>
        <p>Si no vuelve, tocá «Reintentar». {error.digest && <code className="text-xs">({error.digest})</code>}</p>
        <div>
          <Button variant="outline" size="sm" onClick={() => retry()}>
            Reintentar
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
