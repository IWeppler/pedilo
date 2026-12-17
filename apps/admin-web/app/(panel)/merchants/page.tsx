import type { DirectoryMerchant } from "@pedilo/api-client";
import { cityKey, formatARS } from "@pedilo/domain";
import { Suspense } from "react";

import { Kpi, KpiRow, num } from "@/components/kpi";
import { ListFilters } from "@/components/list-filters";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { adminCall } from "@/lib/api";

import { CloseWeekButton } from "./close-week-button";
import { MerchantsTable } from "./merchants-table";
import { OptionsPanel } from "./options-panel";
import { type Situation, SITUATIONS } from "./situation";

// La página queda síncrona: los datos se leen dentro de <Suspense> (cacheComponents).
export default function MerchantsPage({ searchParams }: PageProps<"/merchants">) {
  return (
    <div data-wide className="grid min-w-0 gap-6">
      <PageHeader title="Comercios" />
      <Suspense fallback={<TableSkeleton rows={8} />}>
        <Merchants searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const DEBT: Record<string, { label: string; matches: (m: DirectoryMerchant) => boolean }> = {
  OWES: { label: "Deben", matches: (m) => m.debtMinor > 0 },
  LATE: { label: "Deben y ya venció", matches: (m) => m.lateDays > 0 },
  NONE: { label: "No deben", matches: (m) => m.merchantId !== null && m.debtMinor === 0 },
};

async function Merchants({ searchParams }: { searchParams: PageProps<"/merchants">["searchParams"] }) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 80) : "";
  const status = typeof params.status === "string" && params.status in SITUATIONS ? params.status : "";
  const debt = typeof params.debt === "string" && params.debt in DEBT ? params.debt : "";
  const { items, receivableMinor, unsettledMinor, requireCardPayment } = await adminCall((api) => api.GET("/v1/admin/merchant-directory"));
  const shown = items.filter((m) => (!status || m.situation === status) && (!debt || DEBT[debt]!.matches(m)) && (!q || matches(m, q)));

  const registered = items.filter((m) => m.merchantId !== null);
  const interested = items.length - registered.length;
  const toReview = items.filter((m) => m.situation === "PENDING_REVIEW").length;
  const owing = items.filter((m) => m.debtMinor > 0).length;
  const orders = items.reduce((n, m) => n + m.orders30d, 0);

  return (
    <>
      <KpiRow className="xl:grid-cols-5">
        <Kpi label="Comercios" value={num(registered.length)} hint={`Más ${interested} ${interested === 1 ? "interesado" : "interesados"} de la web`} />
        <Kpi
          label="En la app"
          value={num(items.filter((m) => m.situation === "LISTED").length)}
          hint={toReview > 0 ? `${toReview} para revisar` : "Los clientes les pueden pedir"}
        />
        <Kpi
          label="Vendieron en 30 días"
          value={num(items.filter((m) => m.orders30d > 0).length)}
          hint={`${num(orders)} ${orders === 1 ? "pedido completado" : "pedidos completados"}`}
        />
        <Kpi label="Deuda total" value={formatARS(receivableMinor)} hint={owing === 0 ? "Nadie debe" : owing === 1 ? "Debe 1 comercio" : `Deben ${owing} comercios`} />
        <Kpi label="Sin liquidar" value={formatARS(unsettledMinor)} hint="Todavía no es deuda. La semana se cierra sola los lunes a las 8" action={<CloseWeekButton />} />
      </KpiRow>

      <div className="grid min-w-0 gap-4">
        <ListFilters
          path="/merchants"
          q={q}
          label="Buscar comercios"
          placeholder="Nombre, rubro o celular"
          selects={[
            {
              name: "status",
              label: "Estado",
              all: "Todos los estados",
              value: status,
              options: (Object.keys(SITUATIONS) as Situation[]).map((s) => [s, SITUATIONS[s].label]),
            },
            { name: "debt", label: "Deuda", all: "Con y sin deuda", value: debt, options: Object.entries(DEBT).map(([key, { label }]) => [key, label]) },
          ]}
        >
          <OptionsPanel required={requireCardPayment} hidden={items.filter((m) => m.missingCard).length} />
        </ListFilters>
        <p role="status" className="text-sm text-muted-foreground tabular-nums">
          {shown.length} en la lista
        </p>
        {shown.length > 0 ? (
          <MerchantsTable items={shown} />
        ) : (
          <p className="rounded-xl border py-12 text-center text-sm text-muted-foreground">
            {q || status || debt ? "Ningún comercio coincide con la búsqueda." : "Todavía no hay comercios."}
          </p>
        )}
      </div>
    </>
  );
}

/** Por nombre, dueño, rubro o parte del celular, con o sin tildes y espacios. */
function matches(m: DirectoryMerchant, q: string): boolean {
  const digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, "") : "";
  if (digits && (m.phone ?? m.contactPhone).replace(/\D/g, "").includes(digits)) return true;
  return [m.name, m.category, m.contact?.name].some((text) => text && cityKey(text).includes(cityKey(q)));
}
