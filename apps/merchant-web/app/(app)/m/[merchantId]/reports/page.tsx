import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { cn } from "@/lib/utils";

import { CustomersTab } from "./customers-tab";
import { DemandTab } from "./demand-tab";
import { EarningsTab } from "./earnings-tab";
import { ReportsFilters } from "./filters";
import { MarketingTab } from "./marketing-tab";
import type { TabProps } from "./parts";
import { ProductsTab } from "./products-tab";
import { QualityTab } from "./quality-tab";
import { SalesTab } from "./sales-tab";

type Props = PageProps<"/m/[merchantId]/reports">;

const TABS = {
  earnings: "Ganancias",
  sales: "Ventas",
  products: "Productos",
  customers: "Clientes",
  marketing: "Publicidad y promos",
  demand: "Horarios",
  quality: "Calidad",
} as const;
type Tab = keyof typeof TABS;

/** Pestañas con selector de fechas (Ganancias tiene su propio selector de 7, 30 o 90 días). */
const RANGE_TABS: Record<Exclude<Tab, "earnings">, (props: TabProps) => Promise<React.JSX.Element>> = {
  sales: SalesTab,
  products: ProductsTab,
  customers: CustomersTab,
  marketing: MarketingTab,
  demand: DemandTab,
  quality: QualityTab,
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const AR_TZ = "America/Argentina/Buenos_Aires";

export default function ReportsPage({ params, searchParams }: Props) {
  return (
    <>
      <PageHeader title="Estadísticas" />
      <Suspense fallback={<TableSkeleton rows={6} />}>
        <Reports params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Reports({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const [{ merchantId }, q] = await Promise.all([params, searchParams]);
  const str = (key: string) => (typeof q[key] === "string" ? (q[key] as string) : undefined);
  const tab: Tab = (str("tab") ?? "") in TABS ? (str("tab") as Tab) : "earnings";
  const from = str("from");
  const to = str("to");
  const query = { from: from && ISO_DATE.test(from) ? from : undefined, to: to && ISO_DATE.test(to) ? to : undefined };

  // Las pestañas conservan el período elegido.
  const href = (t: Tab) => {
    const p = new URLSearchParams({ tab: t });
    if (t !== "earnings" && query.from) p.set("from", query.from);
    if (t !== "earnings" && query.to) p.set("to", query.to);
    return `/m/${merchantId}/reports?${p}`;
  };
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: AR_TZ }).format(new Date());

  return (
    <div className="grid gap-6">
      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Sección del reporte">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link
            key={t}
            href={href(t)}
            aria-current={t === tab ? "page" : undefined}
            className={cn("rounded-md px-3 py-1 text-sm font-medium", t === tab ? "bg-background" : "text-muted-foreground hover:text-foreground")}
          >
            {TABS[t]}
          </Link>
        ))}
      </nav>
      {tab === "earnings" ? (
        <EarningsTab merchantId={merchantId} daysParam={str("days")} />
      ) : (
        <RangeTab
          Content={RANGE_TABS[tab]}
          merchantId={merchantId}
          query={query}
          toolbar={(range) => <ReportsFilters tab={tab} from={range.from} to={range.to} today={today} />}
        />
      )}
    </div>
  );
}

function RangeTab({ Content, ...props }: TabProps & { Content: (props: TabProps) => Promise<React.JSX.Element> }) {
  return <Content {...props} />;
}
