"use client";

import type { OrderStatus } from "@pedilo/api-client";
import { type FulfillmentType, type MerchantOrderAction, orderStatusAfterAction } from "@pedilo/domain";
import { Ellipsis, LoaderCircle } from "lucide-react";
import posthog from "posthog-js";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { printOrder, readPrintSettings } from "@/lib/print";

import { useBoardAction, useRunAction } from "../order-alerts";
import { transitionOrder } from "./actions";
import { useOrderMoves } from "./board";

/** Destinos raros y destructivos: van al menú «⋯», no al lado de la acción de todos los días. */
const IN_MENU: string[] = ["CANCELLED", "DELIVERY_FAILED"];

/**
 * Acciones de un pedido. Una sola principal, de ancho completo, para lo que sigue; abajo las
 * secundarias (rechazar, imprimir, confirmar el cobro) y un menú «⋯» con cancelar.
 * Rechazar, cancelar y «no se pudo entregar» piden el motivo antes de confirmar.
 */
export function OrderActions({
  merchantId,
  orderId,
  status,
  fulfillment,
  scheduled,
  actions,
  demotePrimary,
  cancelLockedHint,
  extra,
  printOn,
}: {
  merchantId: string;
  orderId: string;
  status: OrderStatus;
  fulfillment: FulfillmentType;
  scheduled: boolean;
  actions: MerchantOrderAction[];
  /** Al pasar a este estado sale lo que el equipo eligió imprimir (aceptar, o empezar un programado). */
  printOn?: OrderStatus;
  /** Otra cosa de la tarjeta es lo principal (pedir repartidor): la acción pasa a secundaria con este texto. */
  demotePrimary?: string;
  /** Pasada la ventana para cancelar: el menú lo explica en vez de ofrecerlo. */
  cancelLockedHint?: string;
  /** Botones secundarios que no son cambios de estado (ticket, cobro). */
  extra?: ReactNode;
}) {
  const [withReason, setWithReason] = useState<MerchantOrderAction | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { move, movingTo, errorFor } = useOrderMoves();
  const runAction = useRunAction();

  if (movingTo(orderId)) {
    return (
      <p role="status" className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-muted text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        Guardando…
      </p>
    );
  }

  /** La acción de todos los días: la tarjeta se mueve ya y se guarda de fondo. */
  const advance = (action: MerchantOrderAction) => {
    const to = action.to;
    move({ orderId, from: status, to: orderStatusAfterAction(to, fulfillment, scheduled) }, async () => {
      const result = await runAction(() => transitionOrder(merchantId, orderId, to, {}, new FormData()));
      if ("saved" in result && result.saved) {
        posthog.capture("order_status_updated", { target_status: to.toLowerCase(), requires_reason: false });
        const { auto } = readPrintSettings();
        if (to === printOn && auto !== "none") {
          printOrder(merchantId, orderId, auto).catch(() => {
            // Sin impresora no se frena el pedido: queda el botón de imprimir en la tarjeta.
          });
        }
      }
      return result;
    });
  };
  const error = errorFor(orderId, status);

  if (withReason) {
    return <ReasonForm merchantId={merchantId} orderId={orderId} action={withReason} onCancel={() => setWithReason(null)} />;
  }

  const primary = actions.find((a) => a.tone === "primary");
  const inMenu = actions.filter((a) => IN_MENU.includes(a.to));
  const secondary = actions.filter((a) => a !== primary && !inMenu.includes(a));
  const hasMenu = inMenu.length > 0 || Boolean(cancelLockedHint);
  const hasRow = secondary.length > 0 || Boolean(extra) || hasMenu || Boolean(primary && demotePrimary);
  if (!primary && !hasRow) return null;

  return (
    <div className="@container/actions grid grid-cols-1 gap-2">
      {primary && !demotePrimary && (
        <Button type="button" size="lg" onClick={() => advance(primary)} className="h-auto min-h-11 w-full py-2 whitespace-normal">
          {primary.label}
        </Button>
      )}
      {hasRow && (
        <div className="flex flex-wrap items-start gap-1.5">
          {primary && demotePrimary && (
            <Button type="button" variant="outline" size="sm" onClick={() => advance(primary)}>
              {demotePrimary}
            </Button>
          )}
          {secondary.map((a) => (
            <Button key={a.to} type="button" variant="outline" size="sm" onClick={() => setWithReason(a)}>
              {a.label}…
            </Button>
          ))}
          {extra}
          {hasMenu && (
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger
                render={<Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label="Más acciones" />}
              >
                <Ellipsis aria-hidden />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 gap-1 p-1">
                {inMenu.map((a) => (
                  <button
                    key={a.to}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setWithReason(a);
                    }}
                    className="rounded-md px-2.5 py-2.5 text-left text-sm text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none"
                  >
                    {a.label}…
                  </button>
                ))}
                {cancelLockedHint && <p className="px-2.5 py-2 text-xs text-muted-foreground">{cancelLockedHint}</p>}
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Rechazar, cancelar o «no se pudo entregar»: se confirma con el motivo, sin adelantar el cambio. */
function ReasonForm({
  merchantId,
  orderId,
  action,
  onCancel,
}: {
  merchantId: string;
  orderId: string;
  action: MerchantOrderAction;
  onCancel: () => void;
}) {
  const [state, formAction, pending] = useBoardAction(async (prev, formData) => {
    const result = await transitionOrder(merchantId, orderId, action.to, prev, formData);
    if (result.saved) {
      posthog.capture("order_status_updated", { target_status: action.to.toLowerCase(), requires_reason: true });
    }
    return result;
  });
  // Controlado: si falla, el motivo escrito no se pierde.
  const [reason, setReason] = useState("");
  const error = state.fieldErrors?.reason ?? state.message;

  return (
    <form action={formAction} className="grid grid-cols-1 gap-1.5" aria-busy={pending}>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          name="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-label={`Motivo para «${action.label}» (lo ve el cliente)`}
          placeholder="Motivo (lo ve el cliente)"
          required
          maxLength={300}
          autoFocus
          className="w-full sm:w-72"
        />
        <Button type="submit" variant="destructive" size="sm" disabled={pending}>
          {pending && <LoaderCircle className="animate-spin" aria-hidden />}
          Confirmar: {action.label.toLowerCase()}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Volver
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </form>
  );
}
