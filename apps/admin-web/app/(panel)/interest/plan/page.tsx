import { formatARSWhole } from "@pedilo/domain";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { Expenses } from "./expenses";
import { PlanEditor } from "./plan-editor";

export default function PlanPage() {
  return (
    <>
      <PageHeader title="Plan de inversión" description="Se ve en el informe, solo con los links que lo incluyen. Las metas se comparan solas con los pedidos reales." />
      <Link href="/interest/sponsors" className="w-fit text-sm underline underline-offset-4">
        Volver a los links
      </Link>
      <Suspense fallback={<TableSkeleton rows={6} />}>
        <Plan />
      </Suspense>
    </>
  );
}

async function Plan() {
  const { plan, expenses } = await adminCall((api) => api.GET("/v1/admin/launch-plan"));
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Gastos hechos</CardTitle>
          <p className="text-sm text-muted-foreground">
            Van {formatARSWhole(expenses.reduce((n, e) => n + e.amountMinor, 0))}. Las promociones no se anotan: se suman solas desde los pedidos.
          </p>
        </CardHeader>
        <CardContent>
          <Expenses expenses={expenses} />
        </CardContent>
      </Card>
      <PlanEditor plan={plan} />
    </>
  );
}
