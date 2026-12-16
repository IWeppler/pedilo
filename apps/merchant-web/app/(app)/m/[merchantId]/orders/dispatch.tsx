"use client";

import type { MerchantOrder } from "@pedilo/api-client";
import {
  DELIVERY_STATUS_LABELS,
  type DeliveryStatus,
  formatARS,
  VEHICLE_LABELS,
  type Vehicle,
} from "@pedilo/domain";
import { minorToPesosInput } from "@pedilo/web-utils";
import { Bike, ChevronDown, LoaderCircle } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  cancelDispatch,
  reofferDispatch,
  requestDispatch,
  resetDispatchPin,
} from "./actions";
import { useBoardAction, useMinutesLeft } from "../order-alerts";

type Dispatch = NonNullable<MerchantOrder["dispatch"]>;

const REQUESTABLE = ["ACCEPTED", "PREPARING", "READY"];
/** Estados cuyo motivo ya lo dice el resumen («nadie aceptó») o lo escribió el propio comercio. */
const QUIET_REASON: DeliveryStatus[] = ["OFFERED", "OFFER_EXPIRED", "CANCELLED"];
const CANCELLABLE: DeliveryStatus[] = [
  "OFFERED",
  "OFFER_EXPIRED",
  "COURIER_CANCELLED",
  "ASSIGNED",
  "ARRIVING_PICKUP",
  "DELIVERY_NEEDED",
];
/** Motivo que queda registrado cuando el comercio cancela la búsqueda para llevarlo él. */
const OWN_DELIVERY_REASON = "Lo lleva el comercio";

/**
 * Cuánto subir si nadie aceptó: un 20%, redondeado hacia arriba a $100, y al menos $100 más.
 * Proporcional a la tarifa de la ciudad, así sirve igual en un pueblo que en una ciudad grande.
 */
function raisedFee(feeMinor: number): number {
  const step = 100_00;
  return Math.max(feeMinor + step, Math.ceil((feeMinor * 1.2) / step) * step);
}

/**
 * Repartidor de Voyya para un pedido con envío (ADR 0014). La tarifa no se escribe: es la del
 * envío del pedido (la de la ciudad). Si nadie acepta, un botón la sube; si no, el comercio lo
 * lleva por su cuenta.
 */
export function DispatchPanel({
  merchantId,
  order,
  early = false,
}: {
  merchantId: string;
  order: MerchantOrder;
  /** Todavía en cocina: se puede pedir antes para que llegue justo, pero no es lo principal. */
  early?: boolean;
}) {
  if (order.fulfillmentType !== "DELIVERY") return null;
  const d = order.dispatch;
  if (!d) {
    if (!REQUESTABLE.includes(order.status)) return null;
    return <RequestButton merchantId={merchantId} orderId={order.id} feeMinor={order.deliveryFeeMinor} early={early} />;
  }
  return <DispatchStatus merchantId={merchantId} d={d} departOrderId={order.status === "READY" ? order.id : null} />;
}

/**
 * Pedir repartidor en un clic, con la tarifa de envío del pedido y PIN de entrega. Si el envío
 * del pedido es $0 (el comercio no lo cobra), no hay nada que sugerir: se escribe cuánto se le paga.
 */
function RequestButton({
  merchantId,
  orderId,
  feeMinor,
  early,
}: {
  merchantId: string;
  orderId: string;
  feeMinor: number;
  early: boolean;
}) {
  const [state, formAction, pending] = useBoardAction(requestDispatch.bind(null, merchantId, orderId));
  if (feeMinor === 0) {
    return (
      <form action={formAction} className="grid grid-cols-1 gap-1.5" aria-busy={pending}>
        <input type="hidden" name="requirePin" value="on" />
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-sm">
            Le pagás $
            <Input name="fee" inputMode="decimal" required className="w-24" aria-label="Pago al repartidor en pesos" />
          </label>
          <Button type="submit" size="sm" variant={early ? "outline" : "default"} disabled={pending}>
            {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Bike aria-hidden />}
            {early ? "Pedir repartidor ya" : "Pedir repartidor"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">El envío de este pedido es gratis para el cliente: poné cuánto le pagás al repartidor.</p>
        {state.message && <p className="text-xs text-destructive">{state.message}</p>}
      </form>
    );
  }
  return (
    <form action={formAction} className="grid grid-cols-1 gap-1" aria-busy={pending}>
      <input type="hidden" name="fee" value={minorToPesosInput(feeMinor)} />
      <input type="hidden" name="requirePin" value="on" />
      <Button
        type="submit"
        size={early ? "sm" : "lg"}
        variant={early ? "outline" : "default"}
        disabled={pending}
        className={cn("whitespace-normal", early ? "justify-self-start" : "h-auto min-h-11 w-full py-2")}
      >
        {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : early && <Bike aria-hidden />}
        <span>
          {early ? "Pedir repartidor ya" : "Pedir repartidor"} <span className="whitespace-nowrap tabular-nums">{formatARS(feeMinor)}</span>
        </span>
      </Button>
      {state.message && <p className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}

/** Volver a publicar la oferta con una tarifa (más alta si nadie la quiso). */
function ReofferButton({ merchantId, deliveryId, feeMinor, label }: { merchantId: string; deliveryId: string; feeMinor: number; label: string }) {
  const [state, formAction, pending] = useBoardAction(reofferDispatch.bind(null, merchantId, deliveryId));
  return (
    <form action={formAction} className="grid grid-cols-1 gap-1" aria-busy={pending}>
      <input type="hidden" name="fee" value={minorToPesosInput(feeMinor)} />
      <Button type="submit" size="sm" disabled={pending} className="h-auto min-h-9 pointer-coarse:min-h-11 w-full whitespace-normal py-1.5">
        {pending && <LoaderCircle className="animate-spin" aria-hidden />}
        {label}
      </Button>
      {state.message && <p className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}

/**
 * «Lo llevo yo»: cancela la búsqueda. Pide confirmar con un segundo toque (no se puede volver a
 * pedir repartidor para ese pedido), pero no un motivo: el motivo es obvio. Con el pedido listo
 * (`departOrderId`), en el mismo paso lo marca como salido y pasa a «En camino».
 */
function OwnDeliveryButton({
  merchantId,
  deliveryId,
  departOrderId,
  confirming,
  onConfirming,
}: {
  merchantId: string;
  deliveryId: string;
  departOrderId: string | null;
  confirming: boolean;
  onConfirming: (v: boolean) => void;
}) {
  const [state, formAction, pending] = useBoardAction(cancelDispatch.bind(null, merchantId, deliveryId));
  if (!confirming) {
    return (
      <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 pointer-coarse:min-h-11 w-full whitespace-normal py-1.5" onClick={() => onConfirming(true)}>
        Lo llevo yo
      </Button>
    );
  }
  return (
    <form action={formAction} className="col-span-full grid grid-cols-1 gap-1.5" aria-busy={pending}>
      <input type="hidden" name="reason" value={OWN_DELIVERY_REASON} />
      {departOrderId && <input type="hidden" name="departOrderId" value={departOrderId} />}
      <p className="text-xs">
        {departOrderId
          ? "Se cancela la búsqueda y el pedido pasa a «En camino»: lo llevás vos. ¿Seguís?"
          : "Se cancela la búsqueda y el envío lo hacés vos. ¿Seguís?"}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button type="submit" size="sm" variant="destructive" disabled={pending} className="h-auto min-h-9 pointer-coarse:min-h-11 whitespace-normal py-1.5">
          {pending && <LoaderCircle className="animate-spin" aria-hidden />}
          Sí, lo llevo yo
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 pointer-coarse:min-h-11 whitespace-normal py-1.5" onClick={() => onConfirming(false)}>
          No
        </Button>
      </div>
      {state.message && <p className="text-xs text-destructive">{state.message}</p>}
    </form>
  );
}

function DispatchStatus({ merchantId, d, departOrderId }: { merchantId: string; d: Dispatch; departOrderId: string | null }) {
  const status = d.status as DeliveryStatus;
  const searching = status === "OFFERED";
  const minutes = useMinutesLeft(searching ? d.offerExpiresAt : null);
  const teamFirst = useUntil(searching ? d.priorityUntil : null);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pinState, pinAction, pinPending] = useBoardAction(resetDispatchPin.bind(null, merchantId, d.id));

  // Hay que hacer algo: nadie aceptó, el repartidor canceló o falta uno. Los botones quedan a la vista.
  const needsYou = status === "OFFER_EXPIRED" || status === "COURIER_CANCELLED" || status === "DELIVERY_NEEDED";
  const canLeave = CANCELLABLE.includes(status);
  const reoffer =
    status === "OFFER_EXPIRED"
      ? { feeMinor: raisedFee(d.courierFeeMinor), label: `Subir a ${formatARS(raisedFee(d.courierFeeMinor))}` }
      : status === "COURIER_CANCELLED"
        ? { feeMinor: d.courierFeeMinor, label: "Buscar otro" }
        : null;
  const hasDetails =
    Boolean(d.courier) || Boolean(d.pin && status !== "DELIVERED") || (Boolean(d.statusReason) && !QUIET_REASON.includes(status)) || (canLeave && !needsYou);
  const expanded = (open && hasDetails) || d.pinLocked;
  const detailsId = `dispatch-${d.id}`;

  const summary = (
    <span className="min-w-0 flex-1">
      <span className="font-medium">{status === "OFFER_EXPIRED" ? "Nadie aceptó" : DELIVERY_STATUS_LABELS[status]}</span>
      {d.courier && <span className="text-muted-foreground"> · {d.courier.name}</span>}
      <span className="text-muted-foreground">
        {status === "OFFER_EXPIRED" ? " por " : " · le pagás "}
        {formatARS(d.courierFeeMinor)}
      </span>
      {teamFirst ? (
        <span className="text-muted-foreground"> · primero a tu equipo</span>
      ) : (
        searching && minutes !== null && <span className="text-muted-foreground"> · vence en {minutes} min</span>
      )}
    </span>
  );
  const icon = (
    <span className="flex h-5 items-center">
      {searching ? <SearchingDot still /> : <Bike className="size-4 shrink-0" aria-hidden />}
    </span>
  );

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-2 rounded-lg border px-2.5 py-2 text-sm",
        needsYou || d.pinLocked ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40" : "bg-muted/40",
      )}
    >
      {hasDetails ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={expanded}
          aria-controls={detailsId}
          className="flex w-full items-start gap-2 text-left"
        >
          {icon}
          {summary}
          <ChevronDown
            className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out", expanded && "rotate-180")}
            aria-hidden
          />
        </button>
      ) : (
        <p className="flex items-start gap-2">
          {icon}
          {summary}
        </p>
      )}

      {/* Lo que hay que decidir, uno al lado del otro y siempre a la vista. */}
      {needsYou && (reoffer || canLeave) && (
        <div className="grid grid-cols-2 gap-2">
          {reoffer && !confirming && (
            <ReofferButton merchantId={merchantId} deliveryId={d.id} feeMinor={reoffer.feeMinor} label={reoffer.label} />
          )}
          {canLeave && (
            <div className={cn(confirming && "col-span-2")}>
              <OwnDeliveryButton merchantId={merchantId} deliveryId={d.id} departOrderId={departOrderId} confirming={confirming} onConfirming={setConfirming} />
            </div>
          )}
        </div>
      )}

      {expanded && (
        <div id={detailsId} className="grid grid-cols-1 gap-1.5">
          {d.courier && (
            <p>
              {VEHICLE_LABELS[d.courier.vehicle as Vehicle]} ·{" "}
              <a href={`tel:${d.courier.phone.replace(/[^\d+]/g, "")}`} className="underline underline-offset-2">
                {d.courier.phone}
              </a>
              {d.courierLocation && (
                <>
                  {" · "}
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${d.courierLocation.lat},${d.courierLocation.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2"
                  >
                    ver dónde está
                  </a>
                  <span className="text-muted-foreground"> ({locationAge(d.courierLocation.recordedAt)})</span>
                </>
              )}
            </p>
          )}
          {d.pin && status !== "DELIVERED" && (
            <p title="Lo tiene el cliente y se lo da al repartidor al recibir">
              <span className="text-muted-foreground">PIN de entrega </span>
              <span className="font-mono font-semibold tracking-widest">{d.pin}</span>
            </p>
          )}
          {d.pinLocked && (
            <form action={pinAction} className="flex flex-wrap items-center gap-2 text-destructive">
              <span>El repartidor erró el PIN demasiadas veces.</span>
              <Button type="submit" size="sm" variant="outline" disabled={pinPending}>
                {pinPending && <LoaderCircle className="animate-spin" aria-hidden />}
                Desbloquear PIN
              </Button>
              {pinState.message && <span className="text-xs">{pinState.message}</span>}
            </form>
          )}
          {d.statusReason && !QUIET_REASON.includes(status) && <p className="text-muted-foreground">Motivo: {d.statusReason}</p>}
          {canLeave && !needsYou && (
            <div className="grid grid-cols-2 gap-2">
              <OwnDeliveryButton merchantId={merchantId} deliveryId={d.id} departOrderId={departOrderId} confirming={confirming} onConfirming={setConfirming} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Punto de «buscando repartidor». Titila solo en el aviso de arriba del tablero: una animación
 * constante por tarjeta cansa la vista. Quieto también si el sistema pide menos movimiento.
 */
const TICK_MS = 5_000;
function subscribeTick(onChange: () => void) {
  const id = window.setInterval(onChange, TICK_MS);
  return () => window.clearInterval(id);
}
// Redondeado a 5 s: el snapshot es estable entre renders.
const tickSnapshot = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;
const tickServerSnapshot = () => null;

/** true hasta la hora indicada (la prioridad de tu equipo dura 90 s, ADR 0052), con 5 s de margen. */
function useUntil(until: string | null | undefined): boolean {
  const now = useSyncExternalStore(subscribeTick, tickSnapshot, tickServerSnapshot);
  return Boolean(until) && now !== null && new Date(until!).getTime() > now;
}

export function SearchingDot({ still = false }: { still?: boolean }) {
  return (
    <span className="relative flex size-2.5 shrink-0" aria-hidden>
      {!still && (
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-500 opacity-75 motion-reduce:animate-none" />
      )}
      <span className="relative inline-flex size-2.5 rounded-full bg-amber-500" />
    </span>
  );
}

/** Antigüedad de la ubicación del repartidor (ADR 0022). Se recalcula con cada recarga del tablero. */
function locationAge(recordedAt: string): string {
  const min = Math.round(
    (Date.now() - new Date(recordedAt).getTime()) / 60_000,
  );
  return min < 1 ? "recién" : `hace ${min} min`;
}
