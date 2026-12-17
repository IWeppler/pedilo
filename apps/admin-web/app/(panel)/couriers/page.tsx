import type { AdminCourier } from "@pedilo/api-client";
import { cityKey } from "@pedilo/domain";
import { Suspense } from "react";

import { Kpi, KpiRow, num } from "@/components/kpi";
import { ListFilters } from "@/components/list-filters";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { adminCall } from "@/lib/api";

import { CouriersTable } from "./couriers-table";
import { COURIER_STATUS } from "./status";

// La página queda síncrona: los datos se leen dentro de <Suspense> (cacheComponents).
export default function CouriersPage({ searchParams }: PageProps<"/couriers">) {
  return (
    <div data-wide className="grid min-w-0 gap-6">
      <PageHeader title="Repartidores" />
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <Couriers searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const ACTIVITY: Record<string, { label: string; matches: (c: AdminCourier) => boolean }> = {
  ACTIVE: { label: "Repartieron en 30 días", matches: (c) => c.activity.deliveries30d > 0 },
  INACTIVE: { label: "No repartieron en 30 días", matches: (c) => c.activity.deliveries30d === 0 },
};

async function Couriers({ searchParams }: { searchParams: PageProps<"/couriers">["searchParams"] }) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 80) : "";
  const status = typeof params.status === "string" && params.status in COURIER_STATUS ? params.status : "";
  const activity = typeof params.activity === "string" && params.activity in ACTIVITY ? params.activity : "";
  const [couriers, cities] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/couriers")),
    adminCall((api) => api.GET("/v1/admin/cities")),
  ]);
  const shown = couriers.filter((c) => (!status || c.status === status) && (!activity || ACTIVITY[activity]!.matches(c)) && (!q || matches(c, q)));

  const approved = couriers.filter((c) => c.status === "APPROVED");
  const deliveries = couriers.reduce((n, c) => n + c.activity.deliveries30d, 0);
  const toReview = couriers.filter((c) => c.status === "PENDING_REVIEW").length;

  return (
    <>
      <KpiRow>
        <Kpi label="Repartidores" value={num(couriers.length)} hint={`${num(approved.length)} ${approved.length === 1 ? "aprobado" : "aprobados"}`} />
        <Kpi label="Para revisar" value={num(toReview)} hint="Verificá identidad y vehículo antes de aprobar" />
        <Kpi
          label="Repartieron en 30 días"
          value={num(couriers.filter((c) => c.activity.deliveries30d > 0).length)}
          hint={`${num(deliveries)} ${deliveries === 1 ? "entrega" : "entregas"}`}
        />
        <Kpi label="Disponibles ahora" value={num(approved.filter((c) => c.available).length)} hint="Pusieron «Disponible» en la app" />
      </KpiRow>

      <div className="grid min-w-0 gap-4">
        <ListFilters
          path="/couriers"
          q={q}
          label="Buscar repartidores"
          placeholder="Nombre o celular"
          selects={[
            {
              name: "status",
              label: "Estado",
              all: "Todos los estados",
              value: status,
              options: Object.entries(COURIER_STATUS).map(([key, { label }]) => [key, label]),
            },
            { name: "activity", label: "Actividad", all: "Con y sin entregas", value: activity, options: Object.entries(ACTIVITY).map(([key, { label }]) => [key, label]) },
          ]}
        />
        <p role="status" className="text-sm text-muted-foreground tabular-nums">
          {shown.length} en la lista
        </p>
        {shown.length > 0 ? (
          <CouriersTable items={shown} cities={Object.fromEntries(cities.map((c) => [c.id, c.name]))} />
        ) : (
          <p className="rounded-xl border py-12 text-center text-sm text-muted-foreground">
            {q || status || activity ? "Ningún repartidor coincide con la búsqueda." : "Todavía no hay repartidores."}
          </p>
        )}
      </div>
    </>
  );
}

function matches(c: AdminCourier, q: string): boolean {
  const digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, "") : "";
  return cityKey(c.displayName).includes(cityKey(q)) || (digits !== "" && c.phone.replace(/\D/g, "").includes(digits));
}
