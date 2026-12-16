import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { RevokeLink } from "./revoke-link";
import { SponsorLinkForm } from "./sponsor-link-form";

export default function SponsorsPage() {
  return (
    <>
      <PageHeader
        title="Informe para patrocinadores"
        description="Un link privado para cada uno. Muestra totales, nunca nombres, celulares ni emails."
      />
      <Link href="/interest" className="w-fit text-sm underline underline-offset-4">
        Volver a Interesados
      </Link>
      <Link href="/interest/plan" className="w-fit text-sm underline underline-offset-4">
        Editar el plan de inversión
      </Link>
      <Card className="mt-4">
        <CardContent>
          <SponsorLinkForm />
        </CardContent>
      </Card>
      <h2 className="mt-8 mb-3 font-medium">Links creados</h2>
      <Suspense fallback={<TableSkeleton rows={2} />}>
        <Links />
      </Suspense>
    </>
  );
}

async function Links() {
  const links = await adminCall((api) => api.GET("/v1/admin/sponsor-links"));
  if (links.length === 0) return <p className="text-sm text-muted-foreground">Todavía no creaste ninguno.</p>;
  return (
    <ul className="divide-y rounded-lg border">
      {links.map((l) => (
        <li key={l.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4 text-sm">
          <div className="grid min-w-0 flex-1 basis-64 gap-1">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {l.label} <Badge variant={l.active ? "default" : "secondary"}>{l.active ? "Activo" : "Cerrado"}</Badge>
            </p>
            <p className="text-muted-foreground">
              {l.lastViewedAt ? `Última apertura: ${formatDateTime(l.lastViewedAt)}` : "Todavía no lo abrieron"}
            </p>
            {l.active && <p className="text-muted-foreground">Vence: {formatDateTime(l.expiresAt)}</p>}
            <p className="text-muted-foreground">
              {l.ordersSince ? `Muestra los pedidos reales desde el ${l.ordersSince.split("-").reverse().join("/")}` : "No muestra pedidos reales"}
              {l.includesPlan && ". Incluye el plan de inversión"}
            </p>
          </div>
          {l.active && <RevokeLink id={l.id} label={l.label} />}
        </li>
      ))}
    </ul>
  );
}
