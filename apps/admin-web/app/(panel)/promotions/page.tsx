import { formatARS } from "@pedilo/domain";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { TableSkeleton } from "@/components/table-skeleton";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";

const KIND_LABEL = { AUTO: "Automática", WELCOME: "Bienvenida", COUPON: "Cupón" } as const;

export default function PlatformPromotionsPage() {
  return (
    <>
      <PageHeader
        title="Promos de Pedilo"
        description="Las paga Pedilo: se suman a la del comercio y al comercio se le acredita el descuento en la liquidación."
        actions={
          <Link href="/promotions/new" className={buttonVariants()}>
            Nueva promo
          </Link>
        }
      />
      <Card>
        <CardContent>
          <Suspense fallback={<TableSkeleton />}>
            <PromotionsTable />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function PromotionsTable() {
  const promotions = await adminCall((api) => api.GET("/v1/admin/platform-promotions"));
  if (promotions.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Todavía no hay promos de Pedilo.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Promo</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead>Alcance</TableHead>
          <TableHead className="text-right">Usos</TableHead>
          <TableHead className="text-right">Pagado por Pedilo</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead className="w-0">
            <span className="sr-only">Acciones</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {promotions.map((p) => (
          <TableRow key={p.id}>
            <TableCell>
              <span className="font-medium">{p.title}</span>
              <span className="block text-xs text-muted-foreground">
                {p.label}
                {p.code && ` · ${p.code}`}
              </span>
            </TableCell>
            <TableCell>{KIND_LABEL[p.kind]}</TableCell>
            <TableCell className="text-sm text-muted-foreground">
              {p.cityIds ? `${p.cityIds.length} ciudad${p.cityIds.length === 1 ? "" : "es"}` : "Todas las ciudades"}
              {p.merchantIds && ` · ${p.merchantIds.length} comercio${p.merchantIds.length === 1 ? "" : "s"}`}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {p.redemptionsCount}
              {p.maxRedemptions && ` / ${p.maxRedemptions}`}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatARS(p.fundedMinor)}</TableCell>
            <TableCell>
              <StatusBadge active={p.live} />
            </TableCell>
            <TableCell>
              <Link href={`/promotions/${p.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })} aria-label={`Editar ${p.title}`}>
                Editar
              </Link>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
