import { formatARS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";

import { ServiceFeeForm } from "./service-fee-form";
import { SurchargeForm } from "./surcharge-form";

// Los datos van dentro de <Suspense>: con Cache Components, leerlos afuera rompe el build.
export default function FeesPage() {
  return (
    <>
      <PageHeader title="Tarifas" description="Lo que cobra Pedilo y el recargo del envío por ciudad. Los cambios rigen para los pedidos nuevos." />
      <Card>
        <CardContent className="grid gap-3">
          <Suspense fallback={<TableSkeleton rows={2} />}>
            <ServiceFee />
          </Suspense>
        </CardContent>
      </Card>
      <Card className="mt-4">
        <CardContent className="grid gap-3">
          <Suspense fallback={<TableSkeleton rows={2} />}>
            <Surcharges />
          </Suspense>
        </CardContent>
      </Card>
      <Card className="mt-4">
        <CardContent className="grid gap-3">
          <Suspense fallback={<TableSkeleton rows={2} />}>
            <PaymentDifferences />
          </Suspense>
        </CardContent>
      </Card>
    </>
  );
}

async function PaymentDifferences() {
  const reports = await adminCall((api) => api.GET("/v1/admin/payment-differences"));
  return (
    <>
      <h2 className="font-medium">Diferencias de cobro</h2>
      {reports.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay reportes.</p>}
      <ul className="grid gap-3">
        {reports.map((report) => (
          <li key={report.orderId} className="grid gap-1 rounded-lg border p-3 text-sm">
            <p className="font-medium">{report.orderCode} · {report.merchantName}</p>
            <p>Recibido {formatARS(report.collectedMinor)} de {formatARS(report.totalMinor)}</p>
            <p>{report.reason}</p>
            <p className="text-muted-foreground">
              {formatDateTime(report.reportedAt)} · {report.paymentStatus === "APPROVED" ? "Pago confirmado" : "Reporte registrado"}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

const REASON = { RAIN: "Lluvia", DEMAND: "Demanda" } as const;
const time = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });

/** Recargo del envío por lluvia o demanda, por ciudad (ADR 0053). */
async function Surcharges() {
  const rows = await adminCall((api) => api.GET("/v1/admin/delivery-surcharges"));
  return (
    <>
      <h2 className="font-medium">Recargo del envío por lluvia o demanda</h2>
      <p className="text-sm text-muted-foreground">
        Mientras está prendido, el envío de los pedidos de la ciudad sube ese porcentaje (redondeado a $50) y el cliente ve directamente el
        precio nuevo. Como la tarifa sugerida al repartidor es el envío, también sube. Los envíos gratis del comercio siguen gratis. Se apaga
        solo al terminar el plazo.
      </p>
      {rows.length === 0 && <p className="text-sm text-muted-foreground">No hay ciudades activas.</p>}
      <ul className="grid gap-3">
        {rows.map(({ city, surcharge }) => (
          <li key={city.id} className="grid gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {city.name} <span className="font-normal text-muted-foreground">· {city.province}</span>
              </span>
              <Badge variant={surcharge ? "default" : "outline"}>
                {surcharge
                  ? `${REASON[surcharge.reason]}: +${surcharge.percent}% hasta las ${time.format(new Date(surcharge.endsAt))}`
                  : "Sin recargo"}
              </Badge>
            </div>
            <SurchargeForm cityId={city.id} cityName={city.name} current={surcharge} />
          </li>
        ))}
      </ul>
    </>
  );
}

async function ServiceFee() {
  const s = await adminCall((api) => api.GET("/v1/admin/service-fee"));
  const scheduled = s.startsAt !== null && s.amountMinor > 0 && !s.active;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Tarifa de servicio al cliente</h2>
        <Badge variant={s.active ? "default" : "outline"}>
          {s.active
            ? `Se cobra: ${formatARS(s.amountMinor)} por pedido`
            : scheduled
              ? `Se empieza a cobrar el ${formatDateTime(s.startsAt)}`
              : "Todavía no se cobra"}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        La paga el cliente en cada pedido y la ve en el checkout como «Tarifa de servicio». Con tarjeta la retiene Mercado Pago; en efectivo o
        transferencia la cobra el comercio y se le suma a su liquidación.
      </p>
      <ServiceFeeForm settings={s} />
    </>
  );
}
