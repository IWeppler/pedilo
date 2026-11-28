import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Control de fugas (ADR 0038): cuánto cancela cada comercio y qué pedidos cancelados el cliente dice
 * que le entregaron igual. Los que conviene revisar van primero.
 */
export default function CancellationsPage() {
  return (
    <>
      <PageHeader
        title="Cancelaciones"
        description="Pedidos que el comercio rechazó o canceló, y los que el cliente dice que le entregaron igual: posible cobro por fuera de Pedilo."
      />
      <Suspense fallback={<TableSkeleton />}>
        <CancellationsSection />
      </Suspense>
    </>
  );
}

async function CancellationsSection() {
  const report = await adminCall((api) => api.GET("/v1/admin/cancellations", { params: { query: { days: 30 } } }));
  const withActivity = report.merchants.filter((m) => m.merchantCancellations > 0 || m.possibleLeaks > 0);

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Posibles fugas</CardTitle>
          <CardDescription>El comercio canceló o rechazó, y el cliente contestó que se lo entregaron igual. Llamá al comercio y al cliente.</CardDescription>
        </CardHeader>
        <CardContent>
          {report.possibleLeaks.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún cliente avisó de un pedido cancelado que le entregaron igual en los últimos 30 días.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pedido</TableHead>
                  <TableHead>Comercio</TableHead>
                  <TableHead>Motivo del comercio</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Cancelado</TableHead>
                  <TableHead className="text-right">Avisó el cliente</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.possibleLeaks.map((l) => (
                  <TableRow key={l.orderId}>
                    <TableCell className="font-mono">{l.code}</TableCell>
                    <TableCell>
                      <Link href={`/merchants/${l.merchant.id}`} className="font-medium underline-offset-2 hover:underline">
                        {l.merchant.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{l.cancelReason ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatARS(l.totalMinor)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatDateTime(l.cancelledAt)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatDateTime(l.answeredAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Patrones sospechosos</CardTitle>
          <CardDescription>El mismo cliente con 2 o más pedidos cancelados por el mismo comercio, y pedidos cancelados que igual salieron con repartidor.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {report.repeatPairs.length === 0 && report.cancelledAfterPickup.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nada sospechoso en los últimos 30 días.</p>
          ) : (
            <>
              {report.repeatPairs.length > 0 && (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Comercio</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead className="text-right">Cancelados</TableHead>
                      <TableHead>Pedidos</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.repeatPairs.map((p) => (
                      <TableRow key={`${p.merchant.id}-${p.customerPhone}-${p.codes.join()}`}>
                        <TableCell>
                          <Link href={`/merchants/${p.merchant.id}`} className="font-medium underline-offset-2 hover:underline">
                            {p.merchant.name}
                          </Link>
                        </TableCell>
                        <TableCell>
                          {p.customerName} <span className="text-muted-foreground">· {p.customerPhone}</span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{p.cancellations}</TableCell>
                        <TableCell className="font-mono text-xs">{p.codes.join(", ")}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              {report.cancelledAfterPickup.length > 0 && (
                <ul className="grid gap-1 text-sm">
                  {report.cancelledAfterPickup.map((c) => (
                    <li key={c.orderId}>
                      <span className="font-mono">{c.code}</span> ·{" "}
                      <Link href={`/merchants/${c.merchant.id}`} className="font-medium underline-offset-2 hover:underline">
                        {c.merchant.name}
                      </Link>{" "}
                      <span className="text-muted-foreground">· cancelado {formatDateTime(c.cancelledAt)}, pero un repartidor lo retiró</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Comercios, últimos 30 días</CardTitle>
          <CardDescription>
            «Revisar»: cancela más del 10% de sus pedidos (con 10 o más), cancela 3 o más en una semana, tiene alguna posible fuga o un patrón
            sospechoso. Las advertencias se registran en la ficha del comercio: 1 aviso, 2 baja en la lista, 3 pausa del local.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {withActivity.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ningún comercio canceló pedidos en el período.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Comercio</TableHead>
                  <TableHead className="text-right">Cancelados</TableHead>
                  <TableHead className="text-right">Tasa</TableHead>
                  <TableHead className="text-right">Últimos 7 días</TableHead>
                  <TableHead className="text-right">Posibles fugas</TableHead>
                  <TableHead className="text-right">Advertencias</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {withActivity.map((m) => (
                  <TableRow key={m.merchant.id}>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <Link href={`/merchants/${m.merchant.id}`} className="font-medium underline-offset-2 hover:underline">
                          {m.merchant.name}
                        </Link>
                        {m.flagged && <Badge variant="destructive">Revisar</Badge>}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.merchantCancellations} / {m.receivedOrders}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.cancellationRatePct === null ? "—" : `${m.cancellationRatePct.toLocaleString("es-AR")}%`}
                    </TableCell>
                    <TableCell className={cn("text-right tabular-nums", m.lastWeekCancellations >= 3 && "font-semibold text-destructive")}>
                      {m.lastWeekCancellations}
                    </TableCell>
                    <TableCell className={cn("text-right tabular-nums", m.possibleLeaks > 0 && "font-semibold text-destructive")}>{m.possibleLeaks}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.strikes} / 3</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
