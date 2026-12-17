import type { DirectoryCustomer } from "@pedilo/api-client";
import Link from "next/link";
import { Suspense } from "react";

import { Kpi, KpiRow, num, pct } from "@/components/kpi";
import { ListFilters } from "@/components/list-filters";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { adminCall } from "@/lib/api";

import { CustomersTable } from "./customers-table";

const SEGMENTS: Record<DirectoryCustomer["segment"], string> = {
  WEB: "Anotados en la web",
  NO_ORDERS: "Con cuenta, sin pedidos",
  ONE: "1 pedido",
  FEW: "2 a 4 pedidos",
  MANY: "5 pedidos o más",
};
const LAST_ORDER: Record<string, string> = { true: "Pidieron en 30 días", false: "Hace más de 30 días" };

// La página queda síncrona: los datos se leen dentro de <Suspense> (cacheComponents).
export default function CustomersPage({ searchParams }: PageProps<"/customers">) {
  return (
    <div data-wide className="grid min-w-0 gap-6">
      <PageHeader title="Clientes" />
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <Customers searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Customers({ searchParams }: { searchParams: PageProps<"/customers">["searchParams"] }) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 80) : "";
  const segment = (Object.keys(SEGMENTS) as DirectoryCustomer["segment"][]).find((s) => s === params.segment);
  const active = typeof params.active === "string" && params.active in LAST_ORDER ? params.active : "";
  const wanted = Math.min(10_000, Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1));
  const { summary, items, total, page, pageSize } = await adminCall((api) =>
    api.GET("/v1/admin/customer-directory", {
      params: { query: { page: wanted, ...(q && { q }), ...(segment && { segment }), ...(active && { active: active as "true" | "false" }) } },
    }),
  );
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (n: number) => `/customers?${new URLSearchParams({ ...(q && { q }), ...(segment && { segment }), ...(active && { active }), page: String(n) })}`;
  const share = (n: number) => (summary.registered > 0 ? `${pct(n / summary.registered)} de los que tienen cuenta` : "Todavía nadie tiene cuenta");

  return (
    <>
      <KpiRow>
        <Kpi label="Clientes con cuenta" value={num(summary.registered)} hint={`Más ${num(summary.signedUp)} ${summary.signedUp === 1 ? "anotado" : "anotados"} en la web`} />
        <Kpi label="Pidieron en 30 días" value={num(summary.active)} hint={share(summary.active)} />
        <Kpi label="Volvieron a pedir" value={num(summary.repeat)} hint="Hicieron dos pedidos o más" />
        <Kpi label="Todavía no pidieron" value={num(summary.withoutOrders)} hint={share(summary.withoutOrders)} />
      </KpiRow>

      <div className="grid min-w-0 gap-4">
        <ListFilters
          path="/customers"
          q={q}
          label="Buscar clientes"
          placeholder="Nombre, celular o email"
          selects={[
            { name: "segment", label: "Cantidad de pedidos", all: "Todos los clientes", value: segment ?? "", options: Object.entries(SEGMENTS) },
            { name: "active", label: "Último pedido", all: "Cualquier fecha", value: active, options: Object.entries(LAST_ORDER) },
          ]}
        />
        <p role="status" className="text-sm text-muted-foreground tabular-nums">
          {num(total)} en la lista
        </p>
        {items.length > 0 ? (
          <CustomersTable items={items} />
        ) : (
          <p className="rounded-xl border py-12 text-center text-sm text-muted-foreground">
            {q || segment || active ? "Ningún cliente coincide con la búsqueda." : "Todavía no hay clientes."}
          </p>
        )}
        {pages > 1 && (
          <nav className="flex items-center gap-4 text-sm" aria-label="Páginas">
            {page > 1 && (
              <Link className="underline underline-offset-4" href={href(page - 1)}>
                Anterior
              </Link>
            )}
            <span className="text-muted-foreground">
              Página {page} de {pages}
            </span>
            {page < pages && (
              <Link className="underline underline-offset-4" href={href(page + 1)}>
                Siguiente
              </Link>
            )}
          </nav>
        )}
      </div>
    </>
  );
}
