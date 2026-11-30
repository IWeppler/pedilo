import { CLAIM_REASON_LABELS, CLAIM_STATUS_LABELS } from "@pedilo/domain";
import { formatARS } from "@pedilo/domain";
import { formatDateTime, formatMinutes } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

export default function ClaimsPage() {
  return (
    <>
      <PageHeader title="Reclamos" description="Pedilo interviene en los escalados (arriba de la lista): sin respuesta del comercio, en desacuerdo o de salud y seguridad." />
      <Suspense fallback={<TableSkeleton />}>
        <ClaimsSection />
      </Suspense>
    </>
  );
}

async function ClaimsSection() {
  const [list, metrics] = await Promise.all([
    adminCall((api) => api.GET("/v1/admin/claims")),
    adminCall((api) => api.GET("/v1/admin/claims/metrics", { params: { query: { days: 30 } } })),
  ]);
  const withClaims = metrics.filter((m) => m.claims > 0);
  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Comercios, últimos 30 días</CardTitle>
          <CardDescription>Mayor tasa de reclamos primero. «Sin respuesta» son los que el comercio dejó vencer.</CardDescription>
        </CardHeader>
        <CardContent>
          {withClaims.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún comercio tuvo reclamos en el período.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Comercio</TableHead>
                  <TableHead className="text-right">Reclamos</TableHead>
                  <TableHead className="text-right">Cada 100 pedidos</TableHead>
                  <TableHead className="text-right">Abiertos</TableHead>
                  <TableHead className="text-right">Sin respuesta</TableHead>
                  <TableHead className="text-right">A la propuesta</TableHead>
                  <TableHead className="text-right">Devuelto</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {withClaims.map((m) => (
                  <TableRow key={m.merchant.id}>
                    <TableCell>
                      <Link href={`/merchants/${m.merchant.id}`} className="font-medium underline-offset-2 hover:underline">
                        {m.merchant.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.claims} / {m.completedOrders}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{m.claimRatePer100 ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.open}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", m.slaMissed > 0 && "font-semibold text-destructive")}>{m.slaMissed}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMinutes(m.medianMinutesToProposal)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatARS(m.refundedMinor)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {list.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay reclamos.</p>}
      {list.map((c) => (
        <Link key={c.id} href={`/claims/${c.id}`}>
          <Card className="hover:bg-muted/40">
            <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-4 text-sm">
              <div className="grid gap-0.5">
                <span className="font-medium">
                  {c.merchant.name} · <span className="font-mono">{c.orderCode}</span> · {CLAIM_REASON_LABELS[c.reason]}
                </span>
                <span className="line-clamp-1 text-muted-foreground">{c.description}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {c.sensitive && <Badge variant="destructive">Salud o seguridad</Badge>}
                <Badge variant={c.status === "ESCALATED" ? "default" : "outline"}>{CLAIM_STATUS_LABELS[c.status]}</Badge>
                <span className="text-xs text-muted-foreground">{formatDateTime(c.createdAt)}</span>
              </div>
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}
