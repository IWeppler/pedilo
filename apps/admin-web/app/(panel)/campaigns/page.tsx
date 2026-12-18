import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { saveDaypart } from "./actions";
import { CampaignCard } from "./campaign-card";
import { DaypartForm } from "./daypart-form";

export default function CampaignsPage() {
  return (
    <>
      <PageHeader
        title="Campañas"
        description="Lo que va arriba en el inicio de la app: una colección para lo que pasa en el pueblo (un partido, San Valentín, la fiesta local). Aparece sola entre sus fechas y se va sola."
        actions={
          <Link href="/campaigns/new" className={buttonVariants()}>
            Nueva campaña
          </Link>
        }
      />
      <Suspense fallback={<TableSkeleton rows={3} />}>
        <List />
      </Suspense>
      <Card>
        <CardContent className="grid gap-4">
          <div>
            <h2 className="font-medium">Sin campaña: la colección de la hora</h2>
            <p className="text-sm text-muted-foreground">
              Cuando no hay una campaña activa, el inicio muestra platos de comercios abiertos según el momento del día. Elegí qué tipos de comida van en cada uno, así no aparece
              una hamburguesa a las 8 de la mañana.
            </p>
          </div>
          <Suspense fallback={<TableSkeleton rows={2} />}>
            <Dayparts />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function List() {
  const campaigns = await adminCall((api) => api.GET("/v1/admin/campaigns"));
  if (campaigns.length === 0) {
    return (
      <Card>
        <CardContent className="grid justify-items-start gap-2 py-8">
          <p className="font-medium">Todavía no hay campañas</p>
          <p className="text-sm text-muted-foreground">Empezá por una plantilla: San Valentín, el Día del Amigo o el partido del domingo.</p>
          <Link href="/campaigns/new" className={buttonVariants({ variant: "outline" })}>
            Crear la primera
          </Link>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="grid gap-3">
      {campaigns.map((c) => (
        <CampaignCard key={c.id} campaign={c} />
      ))}
    </div>
  );
}

async function Dayparts() {
  const [dayparts, foodTypes] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/home-dayparts")),
    adminCall((api) => api.GET("/v1/admin/categories", { params: { query: { kind: "PRODUCT" } } })),
  ]);
  const options = foodTypes.map((f) => ({ id: f.id, name: f.name }));
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {dayparts.map((d) => (
        <DaypartForm key={d.key} action={saveDaypart.bind(null, d.key)} daypart={d} foodTypes={options} />
      ))}
    </div>
  );
}
