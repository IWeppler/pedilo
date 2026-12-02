import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

import { ReviewButtons } from "./review-buttons";
import { AdSettingsForm } from "./settings-form";

const TABS = ["IN_REVIEW", "APPROVED", "REJECTED"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { IN_REVIEW: "Por revisar", APPROVED: "Aprobados", REJECTED: "Rechazados" };

const PHASE_LABEL: Record<string, string> = {
  IN_REVIEW: "En revisión",
  REJECTED: "Rechazado",
  SCHEDULED: "Programado",
  LIVE: "Activo",
  PAUSED: "Pausado",
  ENDED: "Terminado",
};

const ACTION_LABEL: Record<string, string> = {
  CREATED: "Creado",
  EDITED: "Editado",
  SUBMITTED: "Enviado a revisión",
  APPROVED: "Aprobado",
  REJECTED: "Rechazado",
  PAUSED: "Pausado",
  RESUMED: "Reanudado",
};

export default function AdsPage({ searchParams }: PageProps<"/ads">) {
  return (
    <>
      <PageHeader
        title="Moderación publicitaria"
        description="Banners de los comercios (ADR 0048). Aprobar los publica entre sus fechas y carga el cobro en la liquidación; rechazar pide un motivo concreto."
      />
      <Card className="mb-6">
        <CardContent className="grid gap-3">
          <div>
            <h2 className="font-medium">Tarifa y cupo</h2>
            <p className="text-sm text-muted-foreground">
              El precio de un banner es días × precio por día; se fija al enviarlo a revisión y se cobra al aprobarlo.
            </p>
          </div>
          <Suspense fallback={<TableSkeleton rows={1} />}>
            <Settings />
          </Suspense>
        </CardContent>
      </Card>
      <Suspense fallback={<TableSkeleton rows={3} />}>
        <AdsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Settings() {
  const settings = await adminCall((api) => api.GET("/v1/admin/ads/settings"));
  return <AdSettingsForm settings={settings} />;
}

async function AdsSection({ searchParams }: { searchParams: PageProps<"/ads">["searchParams"] }) {
  const raw = (await searchParams).status;
  const status: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : "IN_REVIEW";
  const [banners, cities] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/banners", { params: { query: { status } } })),
    adminCall((api) => api.GET("/v1/admin/cities")),
  ]);
  const cityName = new Map(cities.map((c) => [c.id, c.name]));

  return (
    <div className="grid gap-4">
      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Estado">
        {TABS.map((tab) => (
          <Link
            key={tab}
            href={`/ads?status=${tab}`}
            aria-current={tab === status ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium transition-colors",
              tab === status ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {TAB_LABEL[tab]}
          </Link>
        ))}
      </nav>

      {banners.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No hay banners acá.</p>}

      {banners.map((b) => (
        <Card key={b.id}>
          <CardContent className="grid gap-4 lg:grid-cols-[22rem_1fr]">
            {/* Vista previa como en la app: 2:1 con la etiqueta «Publicidad». */}
            <div className="relative aspect-[2/1] w-full overflow-hidden rounded-xl border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen de la API */}
              {b.imageUrl && <img src={b.imageUrl} alt={b.title} className="size-full object-cover" />}
              <span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">Publicidad</span>
            </div>
            <div className="grid content-start gap-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{b.merchantName}</span>
                <Badge variant="outline">{PHASE_LABEL[b.phase] ?? b.phase}</Badge>
              </div>
              <p>
                «{b.title}» · Home de {cityName.get(b.cityId) ?? "—"}
              </p>
              <p className="text-muted-foreground">
                {formatDateTime(b.startsAt)} → {formatDateTime(b.endsAt)} · {b.days} {b.days === 1 ? "día" : "días"} · {formatARS(b.priceMinor)}
              </p>
              {b.status === "APPROVED" && (
                <p className="text-muted-foreground">
                  {b.impressions} vistas · {b.clicks} toques
                </p>
              )}
              {b.rejectionReason && <p className="text-destructive">Motivo: {b.rejectionReason}</p>}
              <details className="text-muted-foreground">
                <summary className="cursor-pointer">Historial ({b.events.length})</summary>
                <ul className="mt-1 space-y-0.5">
                  {b.events.map((e, i) => (
                    <li key={i}>
                      {formatDateTime(e.createdAt)} · {ACTION_LABEL[e.action] ?? e.action}
                      {e.reason && `: ${e.reason}`}
                    </li>
                  ))}
                </ul>
              </details>
              {b.status === "IN_REVIEW" && (
                <div className="mt-2">
                  <ReviewButtons bannerId={b.id} />
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
