import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { ListFilters } from "@/components/list-filters";
import { OrderStatusBadge } from "@/components/order-status-badge";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminCall } from "@/lib/api";
import { ago, FULFILLMENT_LABELS, PAYMENT_METHOD_LABELS, statusTone } from "@/lib/orders";

type Search = { q?: string; scope?: string; before?: string };
const SCOPES = new Set(["active", "done"]);

/** Pedidos para soporte (ADR 0102): encontrar uno y ver qué le pasó. */
export default function OrdersPage({ searchParams }: PageProps<"/orders">) {
  return (
    <>
      <PageHeader
        title="Pedidos"
        description={
          <>
            Buscá por código, teléfono o nombre del cliente o del comercio. Desde cualquier pantalla: <kbd className="rounded border px-1 font-sans text-xs">Ctrl</kbd>{" "}
            <kbd className="rounded border px-1 font-sans text-xs">K</kbd>.
          </>
        }
      />
      <Suspense fallback={<TableSkeleton />}>
        <OrdersSection searchParams={searchParams as Promise<Search>} />
      </Suspense>
    </>
  );
}

async function OrdersSection({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const scope = typeof sp.scope === "string" && SCOPES.has(sp.scope) ? (sp.scope as "active" | "done") : undefined;
  const before = typeof sp.before === "string" ? sp.before : undefined;
  const { orders, nextBefore } = await adminCall((api) =>
    api.GET("/v1/admin/orders", { params: { query: { ...(q && { q }), ...(scope && { scope }), ...(before && { before }) } } }),
  );
  const more = nextBefore ? `/orders?${new URLSearchParams({ ...(q && { q }), ...(scope && { scope }), before: nextBefore })}` : null;

  return (
    <div className="grid gap-4">
      <ListFilters
        path="/orders"
        q={q}
        label="Buscar pedidos"
        placeholder="P-7K3Q, 3491 123456, Juan, Pizzería…"
        selects={[{ name: "scope", label: "Estado", all: "Todos", value: scope ?? "", options: [["active", "En curso"], ["done", "Terminados"]] }]}
      />
      <Card>
        <CardContent>
          {orders.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {q ? `Ningún pedido coincide con «${q}». Probá con el código sin la P, o con los últimos números del teléfono.` : "Todavía no hay pedidos."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pedido</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Comercio</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Cómo</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Hecho</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((o) => (
                  <TableRow key={o.id} className="relative">
                    <TableCell className="font-mono font-medium">
                      {/* Toda la fila abre el pedido. */}
                      <Link href={`/orders/${o.id}`} className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
                        {o.code}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <OrderStatusBadge status={o.status} />
                    </TableCell>
                    <TableCell>{o.merchant.name}</TableCell>
                    <TableCell>
                      {o.customer.name} <span className="text-muted-foreground tabular-nums">· {o.customer.phone}</span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {FULFILLMENT_LABELS[o.fulfillmentType]}, {PAYMENT_METHOD_LABELS[o.paymentMethod]?.toLowerCase()}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatARS(o.totalMinor)}</TableCell>
                    <TableCell className="text-right text-muted-foreground" title={formatDateTime(o.createdAt)}>
                      {statusTone(o.status) === "live" ? <span className="text-foreground">{ago(o.createdAt)}</span> : formatDateTime(o.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      {(before || more) && (
        <div className="flex justify-end gap-2">
          {before && (
            <Link href={`/orders?${new URLSearchParams({ ...(q && { q }), ...(scope && { scope }) })}`} className={buttonVariants({ variant: "ghost" })}>
              Volver a los más nuevos
            </Link>
          )}
          {more && (
            <Link href={more} className={buttonVariants({ variant: "outline" })}>
              Ver más viejos
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
