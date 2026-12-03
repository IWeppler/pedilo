import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { merchantCall } from "@/lib/api";

import { BannerButtons } from "./banner-buttons";

type Props = PageProps<"/m/[merchantId]/banners">;

const PHASE: Record<string, { label: string; tone: "default" | "secondary" | "outline" | "destructive" }> = {
  DRAFT: { label: "Borrador", tone: "outline" },
  IN_REVIEW: { label: "En revisión", tone: "secondary" },
  REJECTED: { label: "Rechazado", tone: "destructive" },
  SCHEDULED: { label: "Programado", tone: "secondary" },
  LIVE: { label: "Activo", tone: "default" },
  PAUSED: { label: "Pausado", tone: "outline" },
  ENDED: { label: "Terminado", tone: "outline" },
};

// Todo dentro de <Suspense>: con Cache Components, leer `params` afuera rompe el build.
export default function BannersPage({ params }: Props) {
  return (
    <Suspense fallback={<TableSkeleton rows={3} />}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<Props, "params">) {
  const { merchantId } = await params;
  return (
    <>
      <PageHeader
        title="Publicidad"
        description="Banners en la pantalla principal de la app, con la etiqueta «Publicidad». Los revisa el equipo de Pedilo antes de publicarlos."
        actions={
          <Link href={`/m/${merchantId}/banners/new`} className={buttonVariants()}>
            Nuevo banner
          </Link>
        }
      />
      <Suspense fallback={<TableSkeleton rows={3} />}>
        <Banners merchantId={merchantId} />
      </Suspense>
    </>
  );
}

async function Banners({ merchantId }: { merchantId: string }) {
  const banners = await merchantCall((api) => api.GET("/v1/merchants/{merchantId}/banners", { params: { path: { merchantId } } }), {
    notFoundOn404: true,
  });
  if (banners.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Todavía no tenés banners. Subí una foto de tu comercio o tus productos y te mostramos cómo queda.
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="grid gap-4">
      {banners.map((b) => {
        const phase = PHASE[b.phase]!;
        const editable = b.status === "DRAFT" || b.status === "REJECTED";
        return (
          <Card key={b.id}>
            <CardContent className="flex flex-col gap-4 sm:flex-row">
              <div className="aspect-[2/1] w-full shrink-0 overflow-hidden rounded-lg border bg-muted sm:w-60">
                {/* eslint-disable-next-line @next/next/no-img-element -- imagen de la API */}
                {b.imageUrl && <img src={b.imageUrl} alt={b.title} className="size-full object-cover" />}
              </div>
              <div className="grid flex-1 content-start gap-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.title}</span>
                  <Badge variant={phase.tone}>{phase.label}</Badge>
                </div>
                <p className="text-muted-foreground">
                  {formatDateTime(b.startsAt)} → {formatDateTime(b.endsAt)} · {b.days} {b.days === 1 ? "día" : "días"} · {formatARS(b.priceMinor)}
                </p>
                {b.status === "APPROVED" && (
                  <p className="text-muted-foreground">
                    {b.impressions} vistas · {b.clicks} toques
                    {b.impressions > 0 && ` (${((b.clicks / b.impressions) * 100).toFixed(1)}%)`}
                  </p>
                )}
                {b.status === "REJECTED" && b.rejectionReason && <p className="text-destructive">Motivo: {b.rejectionReason}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {editable && (
                    <Link href={`/m/${merchantId}/banners/${b.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      Editar
                    </Link>
                  )}
                  <BannerButtons merchantId={merchantId} bannerId={b.id} phase={b.phase} />
                </div>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
