import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

import { AiTab } from "./ai-tab";
import { CouriersTab } from "./couriers-tab";
import { CustomersTab } from "./customers-tab";
import { MetricsFilters } from "./filters";
import { OperationsTab } from "./operations-tab";
import type { TabProps } from "./parts";
import { SalesTab } from "./sales-tab";
import { TrustTab } from "./trust-tab";

const TABS = { sales: "Ventas", customers: "Clientes", operations: "Operación", couriers: "Repartidores", trust: "Confianza", ai: "Uso de IA" } as const;
type Tab = keyof typeof TABS;
const TAB_CONTENT: Record<Tab, (props: TabProps) => Promise<React.JSX.Element>> = {
  sales: SalesTab,
  customers: CustomersTab,
  operations: OperationsTab,
  couriers: CouriersTab,
  trust: TrustTab,
  ai: AiTab,
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f-]{36}$/i;
const AR_TZ = "America/Argentina/Buenos_Aires";

export default function MetricsPage({ searchParams }: PageProps<"/metrics">) {
  return (
    <>
      <PageHeader title="Métricas" />
      <Suspense fallback={<MetricsSkeleton />}>
        <MetricsSection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MetricsSection({ searchParams }: { searchParams: PageProps<"/metrics">["searchParams"] }) {
  const params = await searchParams;
  const pick = (key: string, re: RegExp) => {
    const v = params[key];
    return typeof v === "string" && re.test(v) ? v : undefined;
  };
  const tab: Tab = typeof params.tab === "string" && params.tab in TABS ? (params.tab as Tab) : "sales";
  const query = { from: pick("from", ISO_DATE), to: pick("to", ISO_DATE), cityId: pick("city", UUID) };

  const cities = (await adminCall((api) => api.GET("/v1/admin/cities"))).map((c) => ({ id: c.id, name: c.name }));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: AR_TZ }).format(new Date());

  // Las pestañas conservan el período y la ciudad.
  const href = (t: Tab) => {
    const p = new URLSearchParams({ tab: t });
    if (query.from) p.set("from", query.from);
    if (query.to) p.set("to", query.to);
    if (query.cityId) p.set("city", query.cityId);
    return `/metrics?${p}`;
  };

  const Content = TAB_CONTENT[tab];
  return (
    <div className="grid gap-6">
      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Sección">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link
            key={t}
            href={href(t)}
            aria-current={t === tab ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm font-medium transition-colors",
              t === tab ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {TABS[t]}
          </Link>
        ))}
      </nav>
      <Content
        query={query}
        month={pick("month", MONTH)}
        toolbar={(range) => <MetricsFilters tab={tab} from={range.from} to={range.to} today={today} cityId={query.cityId ?? null} cities={cities} />}
      />
    </div>
  );
}

function MetricsSkeleton() {
  return (
    <div className="grid gap-6">
      <Skeleton className="h-8 w-72" />
      <Skeleton className="h-8 w-80" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <TableSkeleton rows={5} />
    </div>
  );
}
