"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { approveBanner, rejectBanner } from "./actions";

/** Motivos frecuentes: el rechazo tiene que decir qué corregir (ADR 0048). */
const REASONS = [
  "La imagen tiene poca resolución o se ve pixelada. Subí una foto más nítida de al menos 1080 × 540 px.",
  "Tiene teléfonos, WhatsApp o links. Sacalos: los pedidos se hacen por Pedilo.",
  "El texto no se lee bien en un celular. Usá menos texto y más grande.",
  "La foto no es de tu comercio o tus productos, o tiene marcas de agua de otros.",
  "El descuento no dice hasta cuándo vale o el precio no coincide con el de tu menú.",
  "Promociona alcohol sin la leyenda «Beber con moderación. Prohibida su venta a menores de 18 años».",
];

export function ReviewButtons({ bannerId }: { bannerId: string }) {
  const [pending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<{ message?: string | undefined }>) =>
    startTransition(async () => {
      const result = await fn();
      setError(result.message ?? null);
      if (!result.message) setRejecting(false);
    });

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending} onClick={() => run(() => approveBanner(bannerId))}>
          Aprobar y cobrar
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setRejecting((r) => !r)}>
          Rechazar o pedir cambios
        </Button>
      </div>
      {rejecting && (
        <div className="grid gap-2 rounded-lg border p-3">
          <label htmlFor={`reason-${bannerId}`} className="text-sm font-medium">
            Motivo (lo ve el comercio)
          </label>
          <select
            className="rounded-md border bg-background px-2 py-1.5 text-sm"
            value=""
            onChange={(e) => e.target.value && setReason(e.target.value)}
            aria-label="Motivos frecuentes"
          >
            <option value="">Elegir un motivo frecuente…</option>
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <textarea
            id={`reason-${bannerId}`}
            className="min-h-20 rounded-md border bg-background px-2 py-1.5 text-sm"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          <div>
            <Button size="sm" variant="destructive" disabled={pending || reason.trim().length < 10} onClick={() => run(() => rejectBanner(bannerId, reason))}>
              Enviar rechazo
            </Button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
