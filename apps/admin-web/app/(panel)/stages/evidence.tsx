import type { LaunchProgress } from "@pedilo/api-client";
import Link from "next/link";

import { Kpi, KpiRow, num } from "@/components/kpi";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import type { Stage } from "./stage-type";
import { Weeks } from "./weeks";

/** Lo que pasó de verdad: pedidos completados durante la etapa. */
export function Sales({ stage: { sales } }: { stage: Stage }) {
  return (
    <>
      <KpiRow className="lg:grid-cols-3">
        <Kpi label="Pedidos completados" value={num(sales.orders)} hint="En toda la etapa" />
        <Kpi label="Compradores" value={num(sales.buyers)} hint="Personas distintas" />
        <Kpi label="Compradores nuevos" value={num(sales.newBuyers)} hint="Su primer pedido fue en esta etapa" />
      </KpiRow>
      {sales.weeks.length > 0 && <Weeks title="Pedidos por semana" description="Entregados o retirados" weeks={sales.weeks} />}
    </>
  );
}

/** Por qué un comercio aprobado todavía no puede vender. */
export function MerchantSetup({ merchants: m }: { merchants: LaunchProgress["merchants"] }) {
  const missing = [
    ["No cargaron productos", m.withoutMenu],
    ["No cargaron horarios", m.withoutHours],
    ["No aparecen en la app, por deuda o por Mercado Pago", m.hidden],
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h3>Comercios listos para vender</h3>
        </CardTitle>
        <CardDescription>
          {m.ready} de {m.approved} {m.approved === 1 ? "aprobado" : "aprobados"}. A los demás les falta algo de esto; a uno le pueden faltar varias cosas.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <dl className="divide-y">
          {missing.map(([label, n]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2">
              <dt>{label}</dt>
              <dd className="text-base font-semibold tabular-nums">{n}</dd>
            </div>
          ))}
        </dl>
        <Link href="/merchants" className="w-fit underline underline-offset-4">
          Ver comercios
        </Link>
      </CardContent>
    </Card>
  );
}
