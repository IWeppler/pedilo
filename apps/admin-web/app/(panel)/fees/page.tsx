import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { ServiceFeeForm } from "./service-fee-form";

// Los datos van dentro de <Suspense>: con Cache Components, leerlos afuera rompe el build.
export default function FeesPage() {
  return (
    <>
      <PageHeader title="Tarifas" description="Lo que cobra Pedilo. Los cambios rigen para los pedidos nuevos." />
      <Card>
        <CardContent className="grid gap-3">
          <Suspense fallback={<TableSkeleton rows={2} />}>
            <ServiceFee />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function ServiceFee() {
  const s = await adminCall((api) => api.GET("/v1/admin/service-fee"));
  const scheduled = s.startsAt !== null && !s.active;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Tarifa de servicio al cliente</h2>
        <Badge variant={s.active ? "default" : "outline"}>
          {s.active
            ? `Se cobra: ${formatARS(s.amountMinor)} por pedido`
            : scheduled
              ? `Se empieza a cobrar el ${formatDateTime(s.startsAt)}`
              : "Todavía no se cobra"}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        La paga el cliente en cada pedido y la ve en el checkout como «Tarifa de servicio». Con tarjeta la retiene Mercado Pago; en efectivo o
        transferencia la cobra el comercio y se le suma a su liquidación.
      </p>
      <ServiceFeeForm settings={s} />
    </>
  );
}
