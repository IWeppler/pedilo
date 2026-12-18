import { formatARS, PROMO_IMAGE } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

import { FeaturedCancel } from "./featured-cancel";
import { FeaturedForm } from "./featured-form";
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
        title="Publicidad"
        description="Banners de los comercios y destacados en la lista. Aprobar un banner o cargar un destacado lo publica entre sus fechas y carga el cobro en la liquidación."
      />
      <Card>
        <CardContent className="grid gap-3">
          <div>
            <h2 className="font-medium">Tarifa y cupo</h2>
            <p className="text-sm text-muted-foreground">
              El precio es días × precio por día. El de un banner se fija al enviarlo a revisión y se cobra al aprobarlo; el de un destacado, al cargarlo.
            </p>
          </div>
          <Suspense fallback={<TableSkeleton rows={1} />}>
            <Settings />
          </Suspense>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="grid gap-4">
          <div>
            <h2 className="font-medium">Destacados en la lista de comercios</h2>
            <p className="text-sm text-muted-foreground">
              El comercio va en los primeros lugares de la lista de su ciudad, con la etiqueta «Publicidad». Solo se muestra mientras está abierto.
            </p>
          </div>
          <Suspense fallback={<TableSkeleton rows={2} />}>
            <FeaturedSection />
          </Suspense>
        </CardContent>
      </Card>
      <div>
        <h2 className="font-medium">Imágenes de ofertas</h2>
        <p className="text-sm text-muted-foreground">
          La tarjeta de la oferta en el inicio de la app, con la imagen que diseñó el comercio. La franja de abajo la tapa Voyya con el descuento: si hay algo
          importante ahí, rechazala. No se cobra.
        </p>
      </div>
      <Suspense fallback={<TableSkeleton rows={2} />}>
        <PromoImagesSection searchParams={searchParams} />
      </Suspense>
      <h2 className="font-medium">Banners</h2>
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

const FEATURED_PHASE: Record<string, string> = { SCHEDULED: "Programado", LIVE: "Activo", ENDED: "Terminado", CANCELLED: "Sacado" };

async function FeaturedSection() {
  const [featured, merchants, cities, settings] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/featured")),
    adminCall((api) => api.GET("/v1/admin/merchants", { params: { query: { status: "APPROVED" } } })),
    adminCall((api) => api.GET("/v1/admin/cities")),
    adminCall((api) => api.GET("/v1/admin/ads/settings")),
  ]);
  const cityName = new Map(cities.map((c) => [c.id, c.name]));
  return (
    <div className="grid gap-4">
      <FeaturedForm
        merchants={merchants.map((m) => ({ id: m.id, name: m.displayName })).sort((a, b) => a.name.localeCompare(b.name, "es"))}
        cities={cities.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }))}
        dailyMinor={settings.featuredDailyMinor}
      />
      {featured.length > 0 && (
        <ul className="divide-y rounded-lg border text-sm">
          {featured.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="grid gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{f.merchantName}</span>
                  <Badge variant={f.phase === "LIVE" ? "secondary" : "outline"}>{FEATURED_PHASE[f.phase] ?? f.phase}</Badge>
                </div>
                <span className="text-muted-foreground">
                  {cityName.get(f.cityId) ?? "—"} · {formatDateTime(f.startsAt)} → {formatDateTime(f.endsAt)} · {f.days} {f.days === 1 ? "día" : "días"} ·{" "}
                  {formatARS(f.priceMinor)}
                </span>
              </div>
              {(f.phase === "LIVE" || f.phase === "SCHEDULED") && <FeaturedCancel id={f.id} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function PromoImagesSection({ searchParams }: { searchParams: PageProps<"/ads">["searchParams"] }) {
  const raw = (await searchParams).images;
  const status: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : "IN_REVIEW";
  const images = await adminCall((api) => api.GET("/v1/admin/promotion-images", { params: { query: { status } } }));
  const zone = `${PROMO_IMAGE.textZone * 100}%`;

  return (
    <div className="grid gap-4">
      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Estado de las imágenes">
        {TABS.map((tab) => (
          <Link
            key={tab}
            href={`/ads?images=${tab}`}
            scroll={false}
            aria-current={tab === status ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium transition-colors",
              tab === status ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {TAB_LABEL[tab].replace(/os$/, "as")}
          </Link>
        ))}
      </nav>

      {images.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No hay imágenes acá.</p>}

      {images.map((p) => (
        <Card key={p.promotionId}>
          <CardContent className="grid gap-4 lg:grid-cols-[22rem_1fr]">
            {/* Como en la app: la imagen 2:1 y el descuento en la franja de abajo, marcada. */}
            <div className="relative aspect-[2/1] w-full overflow-hidden rounded-xl border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen de la API */}
              <img src={p.imageUrl} alt={`Imagen de la oferta «${p.title}»`} className="size-full object-cover" />
              <div className="absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-b from-black/0 via-black/55 to-black/80 px-4 pb-3" style={{ height: `calc(${zone} + 1.5rem)` }}>
                <p className="truncate text-2xl leading-tight font-extrabold tracking-tight text-white">{p.label}</p>
                <p className="truncate text-[13px] font-semibold text-white/90">{p.merchant.name}</p>
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 border-t-2 border-dashed border-white/80" style={{ height: zone }} />
            </div>
            <div className="grid content-start gap-1.5 text-sm">
              <Link href={`/merchants/${p.merchant.id}`} className="font-medium underline-offset-2 hover:underline">
                {p.merchant.name}
              </Link>
              <p>
                «{p.title}» · {p.label}
              </p>
              <p className="text-muted-foreground">Enviada el {formatDateTime(p.submittedAt)}</p>
              {p.rejectionReason && <p className="text-destructive">Motivo: {p.rejectionReason}</p>}
              {p.status === "IN_REVIEW" && (
                <div className="mt-2">
                  <ReviewButtons bannerId={p.promotionId} kind="promo" />
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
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
