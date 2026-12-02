import { formatARS, VEHICLE_LABELS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { CourierReview } from "./courier-review";

const LABELS: Record<string, string> = { PENDING_REVIEW: "En revisión", APPROVED: "Aprobado", SUSPENDED: "Suspendido", REJECTED: "Rechazado" };
const VARIANTS: Record<string, "default" | "secondary" | "destructive"> = {
  PENDING_REVIEW: "default",
  APPROVED: "secondary",
  SUSPENDED: "destructive",
  REJECTED: "destructive",
};

export default function CouriersPage() {
  return (
    <>
      <PageHeader
        title="Repartidores"
        description="Verificá identidad y vehículo antes de aprobar. Arriba los que esperan revisión. Solo los aprobados reciben ofertas de su ciudad."
      />
      <Suspense fallback={<TableSkeleton />}>
        <CouriersSection />
      </Suspense>
    </>
  );
}

async function CouriersSection() {
  const [couriers, cities] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/couriers")),
    adminCall((api) => api.GET("/v1/admin/cities")),
  ]);
  const cityName = new Map(cities.map((c) => [c.id, c.name]));

  return (
    <div className="grid gap-4">
      {couriers.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay repartidores.</p>}
      {couriers.map((c) => (
        <Card key={c.id}>
          <CardContent className="grid gap-3 pt-4 md:grid-cols-[1fr_auto]">
            <div className="grid gap-1 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {c.displayName} · {VEHICLE_LABELS[c.vehicle]} · {cityName.get(c.cityId) ?? "—"}
                <Badge variant={VARIANTS[c.status] ?? "outline"}>{LABELS[c.status] ?? c.status}</Badge>
              </p>
              <p className="text-muted-foreground">
                <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="underline underline-offset-2">
                  {c.phone}
                </a>{" "}
                · tarifa mínima {formatARS(c.minFeeMinor)} · registrado {formatDateTime(c.createdAt)}
                {c.lastSeenAt && ` · visto ${formatDateTime(c.lastSeenAt)}`}
                {c.status === "APPROVED" && (c.available ? " · disponible" : " · no disponible")}
                {c.rating.summary
                  ? ` · ${c.rating.summary.average.toLocaleString("es-AR")}★ (${c.rating.summary.count})`
                  : " · sin calificaciones"}
              </p>
              {c.statusReason && <p className="text-muted-foreground">Motivo: {c.statusReason}</p>}
            </div>
            <CourierReview courierId={c.id} status={c.status} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
