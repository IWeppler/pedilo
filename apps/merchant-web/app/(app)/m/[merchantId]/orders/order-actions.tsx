"use client";

import type { OrderStatus } from "@pedilo/api-client";
import type { MerchantOrderAction } from "@pedilo/domain";
import { type FormState, initialFormState } from "@pedilo/web-utils";
import { Ellipsis, LoaderCircle } from "lucide-react";
import posthog from "posthog-js";
import { type ReactNode, useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { printOrder, readPrintSettings } from "@/lib/print";
import { cn } from "@/lib/utils";

import { transitionOrder } from "./actions";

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
  actions,
  demotePrimary,
  cancelLockedHint,
  extra,
  printOn,
}: {
  merchantId: string;
  orderId: string;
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

  if (withReason) {
    return <ActionForm merchantId={merchantId} orderId={orderId} action={withReason} onCancel={() => setWithReason(null)} />;
  }

  const primary = actions.find((a) => a.tone === "primary");
  const inMenu = actions.filter((a) => IN_MENU.includes(a.to));
  const secondary = actions.filter((a) => a !== primary && !inMenu.includes(a));
  const hasMenu = inMenu.length > 0 || Boolean(cancelLockedHint);
  const hasRow = secondary.length > 0 || Boolean(extra) || hasMenu || Boolean(primary && demotePrimary);
  if (!primary && !hasRow) return null;

  return (
    <div className="grid grid-cols-1 gap-2">
      {primary && !demotePrimary && (
        <ActionForm merchantId={merchantId} orderId={orderId} action={primary} wide autoPrint={primary.to === printOn} />
      )}
      {hasRow && (
        <div className="flex flex-wrap items-start gap-2">
          {primary && demotePrimary && (
            <ActionForm merchantId={merchantId} orderId={orderId} action={{ ...primary, label: demotePrimary, tone: "neutral" }} />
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
                    className="rounded-md px-2.5 py-2 text-left text-sm text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none"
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
    </div>
  );
}

function ActionForm({
  merchantId,
  orderId,
  action,
  onCancel,
  wide = false,
  autoPrint = false,
}: {
  merchantId: string;
  orderId: string;
  action: MerchantOrderAction;
  onCancel?: () => void;
  wide?: boolean;
  autoPrint?: boolean;
}) {
  const [state, formAction, pending] = useActionState(async (prev: FormState, formData: FormData) => {
    const result = await transitionOrder(merchantId, orderId, action.to as OrderStatus, prev, formData);
    if (result.saved) {
      posthog.capture("order_status_updated", {
        target_status: action.to.toLowerCase(),
        requires_reason: action.needsReason,
      });
    }
    // Se imprime acá y no en un efecto: al aceptar, la tarjeta cambia de columna y se vuelve a montar.
    const { auto } = readPrintSettings();
    if (autoPrint && result.saved && auto !== "none") {
      printOrder(merchantId, orderId, auto).catch(() => {
        // Sin impresora no se frena el pedido: queda el botón de imprimir en la tarjeta.
      });
    }
    return result;
  }, initialFormState);
  const error = state.fieldErrors?.reason ?? state.message;

  return (
    <form action={formAction} className="grid grid-cols-1 gap-1.5" aria-busy={pending}>
      {action.needsReason ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            name="reason"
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
      ) : (
        <Button
          type="submit"
          size={wide ? "lg" : "sm"}
          variant={action.tone === "primary" ? "default" : "outline"}
          disabled={pending}
          className={cn(wide && "h-auto min-h-10 w-full whitespace-normal py-2")}
        >
          {/* El texto queda: el spinner se suma y el botón no cambia de tamaño. */}
          {pending && <LoaderCircle className="animate-spin" aria-hidden />}
          {action.label}
        </Button>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </form>
  );
}
