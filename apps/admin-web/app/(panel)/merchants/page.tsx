import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { MerchantStatusBadge } from "@/components/merchant-status-badge";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";

import { ListingRule } from "./listing-rule";

export default function MerchantsPage() {
  return (
    <>
      <PageHeader
        title="Comercios"
        description="Todos los comercios. Arriba los que esperan revisión, del más antiguo al más nuevo."
      />
      <Suspense fallback={<TableSkeleton />}>
        <MerchantsSection />
      </Suspense>
    </>
  );
}

async function MerchantsSection() {
  const [merchants, rubros, listing] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/merchants")),
    adminCall((api) => api.GET("/v1/admin/categories", { params: { query: { kind: "MERCHANT" } } })),
    // Con una API anterior a la regla (ADR 0071), se toma como no exigida.
    adminCall((api) => api.GET("/v1/merchant-listing-settings")).catch(() => ({ requireCardPayment: false, updatedAt: null })),
  ]);
  // Sin Mercado Pago ni excepción: con el requisito activo no aparecen en la app (ADR 0071).
  const withoutCard = (m: (typeof merchants)[number]) => !m.payment.acceptsCard && !m.payment.cardExempt;
  const hidden = merchants.filter((m) => m.status === "APPROVED" && withoutCard(m)).length;
  const rubroName = new Map(rubros.map((r) => [r.id, r.name]));
  const pending = merchants.filter((m) => m.status === "PENDING_REVIEW").length;

  return (
    <div className="grid gap-4">
      <ListingRule required={listing.requireCardPayment} hidden={hidden} />
      <Card>
        <CardContent>
          {merchants.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Todavía no hay comercios.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Comercio</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="hidden md:table-cell">Rubro</TableHead>
                  <TableHead className="hidden lg:table-cell">Dueño</TableHead>
                  <TableHead className="hidden sm:table-cell">Sucursales</TableHead>
                  <TableHead className="hidden sm:table-cell">Fecha</TableHead>
                  <TableHead className="w-0">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {merchants.map((m) => {
                  const inReview = m.status === "PENDING_REVIEW";
                  return (
                    <TableRow key={m.id}>
                      <TableCell>
                        <div className="grid">
                          <span className="font-medium">{m.displayName}</span>
                          <span className="text-xs text-muted-foreground">{m.legalName}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <MerchantStatusBadge status={m.status} />
                          {m.status === "APPROVED" && withoutCard(m) && (
                            <Badge variant={listing.requireCardPayment ? "destructive" : "outline"}>Sin Mercado Pago</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{rubroName.get(m.categoryId) ?? "—"}</TableCell>
                      <TableCell className="hidden text-sm lg:table-cell">{m.owner?.email ?? "—"}</TableCell>
                      <TableCell className="hidden tabular-nums sm:table-cell">{m.branchCount}</TableCell>
                      <TableCell className="hidden text-sm tabular-nums sm:table-cell">
                        <span className="text-muted-foreground">{inReview ? "Enviado " : "Actualizado "}</span>
                        {formatDateTime(inReview ? m.submittedAt : m.updatedAt)}
                      </TableCell>
                      <TableCell>
                        <Link href={`/merchants/${m.id}`} className={buttonVariants({ variant: inReview ? "default" : "ghost", size: "sm" })}>
                          {inReview ? "Revisar" : "Ver"}
                        </Link>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {merchants.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {merchants.length} comercio{merchants.length === 1 ? "" : "s"}
          {pending > 0 && ` · ${pending} en revisión`}.
        </p>
      )}
    </div>
  );
}
