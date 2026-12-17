"use client";

import type { AdminCourier } from "@pedilo/api-client";
import { formatARS, toArgentineMobile, VEHICLE_LABELS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import { useState } from "react";

import { ContactButton } from "@/components/contacts/contact-button";
import { SidePanel } from "@/components/side-panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { shortDay } from "@/lib/day";
import { rowTarget } from "@/lib/row-target";

import { CourierReview } from "./courier-review";
import { COURIER_STATUS } from "./status";

const stars = (c: AdminCourier) => (c.rating.summary ? `${c.rating.summary.average.toLocaleString("es-AR", { maximumFractionDigits: 1 })} ★` : null);

/** Una fila por repartidor. Al tocarla se abren sus datos y la decisión de aprobarlo o suspenderlo. */
export function CouriersTable({ items, cities }: { items: AdminCourier[]; cities: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<string | null>(null);
  // Se busca en la lista de ahora: después de aprobarlo, el panel muestra el estado nuevo.
  const courier = items.find((c) => c.id === id);
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Repartidor</TableHead>
            <TableHead className="max-sm:hidden">Estado</TableHead>
            <TableHead className="text-right max-sm:hidden">Entregas en 30 días</TableHead>
            <TableHead className="text-right max-lg:hidden">En total</TableHead>
            <TableHead className="text-right max-lg:hidden">Última entrega</TableHead>
            <TableHead className="text-right max-lg:hidden">Calificación</TableHead>
            <TableHead className="pr-4">
              <span className="sr-only">Escribirle</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((c) => {
            const status = <Badge variant={COURIER_STATUS[c.status].variant}>{COURIER_STATUS[c.status].label}</Badge>;
            return (
              <TableRow key={c.id} className="relative">
                <TableCell className="w-full max-w-0 py-2 pl-4">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    className={rowTarget}
                    onClick={() => {
                      setId(c.id);
                      setOpen(true);
                    }}
                  >
                    {c.displayName}
                  </button>
                  <p className="truncate text-xs text-muted-foreground tabular-nums">
                    {VEHICLE_LABELS[c.vehicle]} · {c.phone}
                  </p>
                  <div className="mt-1 sm:hidden">{status}</div>
                </TableCell>
                <TableCell className="max-sm:hidden">{status}</TableCell>
                <TableCell className="text-right tabular-nums max-sm:hidden">{c.activity.deliveries30d || <Nothing />}</TableCell>
                <TableCell className="text-right tabular-nums max-lg:hidden">{c.activity.deliveries || <Nothing />}</TableCell>
                <TableCell className="text-right tabular-nums max-lg:hidden">{c.activity.lastDeliveryAt ? shortDay(c.activity.lastDeliveryAt) : <Nothing />}</TableCell>
                <TableCell className="text-right tabular-nums max-lg:hidden">{stars(c) ?? <Nothing />}</TableCell>
                <TableCell className="pr-4">
                  <ContactButton name={c.displayName} phone={toArgentineMobile(c.phone)} email={null} compact className="relative z-10 w-full" />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {courier && (
        <SidePanel open={open} onOpenChange={setOpen} title={courier.displayName} subtitle={COURIER_STATUS[courier.status].label}>
          <dl className="grid grid-cols-[8.5rem_1fr] gap-x-4 gap-y-2.5">
            <dt className="text-muted-foreground">Celular</dt>
            <dd>
              <a href={`tel:${courier.phone.replace(/[^\d+]/g, "")}`} className="underline underline-offset-4">
                {courier.phone}
              </a>
            </dd>
            {facts(courier, cities[courier.cityId]).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="border-t pt-6">
            <CourierReview key={`${courier.id} ${courier.status}`} courierId={courier.id} status={courier.status} />
          </div>
        </SidePanel>
      )}
    </div>
  );
}

const facts = (c: AdminCourier, city = "—"): [label: string, value: string][] => [
  ...(c.statusReason ? [["Motivo", c.statusReason] as [string, string]] : []),
  ["Vehículo", VEHICLE_LABELS[c.vehicle]],
  ["Ciudad", city],
  ["Tarifa mínima", formatARS(c.minFeeMinor)],
  ["Entregas", `${c.activity.deliveries30d} en 30 días, ${c.activity.deliveries} en total`],
  ["Calificación", c.rating.summary ? `${stars(c)} (${c.rating.summary.count})` : "Sin calificaciones"],
  ...(c.status === "APPROVED" ? [["Ahora", c.available ? "Disponible" : "No disponible"] as [string, string]] : []),
  ...(c.lastSeenAt ? [["Última conexión", formatDateTime(c.lastSeenAt)] as [string, string]] : []),
  ["Se registró", formatDateTime(c.createdAt)],
];

const Nothing = () => <span className="text-muted-foreground">–</span>;
