"use client";

import { DELIVERY_COURIERS_LABELS } from "@pedilo/domain";
import type { FormState } from "@pedilo/web-utils";
import { Check, ExternalLink } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState, useSyncExternalStore } from "react";

import { DeliveryCouriersForm } from "@/components/delivery-couriers-form";
import { SubmitButton } from "@/components/submit-button";
import { Button, buttonVariants } from "@/components/ui/button";
import type { LaunchSteps } from "@/lib/launch";
import { cn } from "@/lib/utils";

import { useDeviceAlerts } from "./order-alerts";

const dismissKey = (merchantId: string) => `pedilo.launch.${merchantId}`;
const LAUNCH_EVENT = "pedilo:launch";

function subscribeLaunch(onChange: () => void) {
  window.addEventListener(LAUNCH_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(LAUNCH_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

interface Step {
  key: string;
  title: string;
  done: boolean;
  /** Lo que quedó, en una línea, cuando está hecho. */
  result: string;
  body: ReactNode;
}

/**
 * «Poné tu comercio en marcha» (ADR 0101): cuatro pasos que se marcan solos con lo que el comercio
 * ya hizo, y un cierre. Los avisos valen por dispositivo: en uno nuevo vuelve a aparecer ese paso.
 * Con todo hecho, el cierre se ve hasta que lo cierra.
 */
export function LaunchGuide({
  merchantId,
  merchantName,
  cityName,
  publicHref,
  steps,
  connectMercadoPago,
  setDeliveryCouriers,
}: {
  merchantId: string;
  merchantName: string;
  cityName: string | null;
  publicHref: string;
  steps: LaunchSteps;
  connectMercadoPago: () => Promise<void>;
  setDeliveryCouriers: (prev: FormState, formData: FormData) => Promise<FormState>;
}) {
  const alerts = useDeviceAlerts();
  const dismissed = useSyncExternalStore(
    subscribeLaunch,
    () => localStorage.getItem(dismissKey(merchantId)) === "done",
    () => true, // en el servidor no se sabe: no se dibuja hasta leerlo
  );
  const base = `/m/${merchantId}`;
  const { menu, payments, delivery } = steps;

  const list: Step[] = [
    {
      key: "menu",
      title: "Armá tu catálogo",
      done: menu.activeProducts > 0,
      result: `${menu.activeProducts} ${menu.activeProducts === 1 ? "producto" : "productos"} a la venta`,
      body: (
        <>
          <p>Cargá lo que vendés, con precio y foto. Lo podés ordenar en secciones y cambiar cuando quieras.</p>
          <div className="flex flex-wrap gap-2">
            <Link href={`${base}/menu/products/new`} className={buttonVariants({ size: "sm" })}>
              Cargar un producto
            </Link>
            <Link href={`${base}/menu`} className={buttonVariants({ size: "sm", variant: "outline" })}>
              Ir al catálogo
            </Link>
          </div>
        </>
      ),
    },
    {
      key: "payments",
      title: "Conectá Mercado Pago",
      done: payments.state === "connected" || payments.state === "exempt" || payments.state === "unavailable",
      result:
        payments.state === "connected"
          ? "Cuenta conectada"
          : payments.state === "exempt"
            ? "No te hace falta"
            : "Todavía no está habilitado en Voyya",
      body: (
        <>
          <p>
            {payments.state === "reauth"
              ? "La conexión venció: volvé a conectar tu cuenta para seguir cobrando con tarjeta."
              : "Tus clientes pagan con tarjeta y la plata entra a tu cuenta de Mercado Pago. Vas a seguir cobrando en efectivo y por transferencia."}
          </p>
          {payments.required && <p className="font-medium text-foreground">Sin esto, tu comercio no aparece en la app.</p>}
          <form action={connectMercadoPago}>
            <SubmitButton size="sm" pendingText="Abriendo Mercado Pago…">
              {payments.state === "reauth" ? "Volver a conectar" : "Conectar Mercado Pago"}
            </SubmitButton>
          </form>
        </>
      ),
    },
    {
      key: "alerts",
      title: "Prendé los avisos con sonido",
      done: alerts.alertsOn,
      result:
        alerts.pushState === "denied"
          ? "Suena la alarma; el navegador bloquea las notificaciones"
          : "Prendidos en este dispositivo",
      body: (
        <>
          <p>
            Suena una alarma mientras haya pedidos sin ver y te llega una notificación aunque tengas el panel cerrado. Vale para este
            dispositivo: prendelo en la computadora o el celular donde atendés.
          </p>
          <Button type="button" size="sm" className="justify-self-start" onClick={alerts.enableAlerts}>
            Prender avisos
          </Button>
        </>
      ),
    },
    {
      key: "delivery",
      title: "Elegí quién reparte",
      done: delivery.choice !== null || !delivery.acceptsDelivery,
      result: delivery.choice ? DELIVERY_COURIERS_LABELS[delivery.choice].title : "Solo retiro en el local",
      body: !delivery.acceptsDelivery ? (
        <p>
          Hoy tenés solo retiro en el local. Si querés hacer envíos, sumá una zona en{" "}
          <Link href={`${base}/local`} className="font-medium text-foreground underline underline-offset-4">
            Local y entregas
          </Link>
          .
        </p>
      ) : (
        <>
          <p>Para los pedidos con envío. Lo podés cambiar cuando quieras desde Repartidores.</p>
          <DeliveryCouriersForm
            action={setDeliveryCouriers}
            value={delivery.choice}
            team={delivery.team}
            couriersHref={`${base}/couriers`}
          />
        </>
      ),
    },
  ];

  const doneCount = list.filter((s) => s.done).length;
  const allDone = doneCount === list.length;
  const firstPending = list.find((s) => !s.done)?.key ?? null;
  const [picked, setPicked] = useState<string | null>(null);
  const open = picked ?? firstPending;

  if (allDone && dismissed) return null;
  const city = cityName ?? "tu ciudad";

  if (allDone) {
    return (
      <section
        aria-labelledby="launch-title"
        className="rounded-xl border bg-card p-6 text-card-foreground duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] animate-in fade-in slide-in-from-bottom-2 motion-reduce:slide-in-from-bottom-0 sm:p-8"
      >
        <p id="launch-title" className="text-sm font-medium text-muted-foreground">
          ¡Felicitaciones!
        </p>
        <p className="mt-2 max-w-[24ch] text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl">
          {merchantName} ya está listo para que {city} lo conozca.
        </p>
        <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground" aria-label="Lo que dejaste listo">
          {list.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <Check className="size-3.5 text-emerald-600" aria-hidden />
              {s.result}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href={publicHref} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
            Ver mi página <ExternalLink aria-hidden />
          </Link>
          <Button
            type="button"
            onClick={() => {
              localStorage.setItem(dismissKey(merchantId), "done");
              window.dispatchEvent(new Event(LAUNCH_EVENT));
            }}
          >
            Listo
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="launch-title" className="rounded-xl border bg-card text-card-foreground">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b p-5 sm:px-6">
        <div className="grid gap-1">
          <h2 id="launch-title" className="text-lg font-semibold tracking-tight">
            Poné tu comercio en marcha
          </h2>
          <p className="text-sm text-muted-foreground">Cuatro pasos para empezar a recibir pedidos sin perderte ninguno.</p>
        </div>
        <div className="grid w-full gap-1.5 sm:w-44" aria-label={`${doneCount} de ${list.length} pasos listos`} role="img">
          <span className="text-sm tabular-nums text-muted-foreground sm:text-right" aria-hidden>
            {doneCount} de {list.length} listos
          </span>
          <span className="grid grid-cols-4 gap-1" aria-hidden>
            {list.map((s) => (
              <span
                key={s.key}
                className={cn("h-1.5 rounded-full transition-colors duration-300", s.done ? "bg-emerald-600" : "bg-muted")}
              />
            ))}
          </span>
        </div>
      </header>

      <ol className="grid p-2 sm:p-3">
        {list.map((s, i) => {
          const expanded = open === s.key;
          return (
            <li key={s.key} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-2 sm:px-3">
              {/* Hilo entre pasos: sigue al número y se corta en el último. */}
              <span aria-hidden className="absolute top-11 bottom-0 left-[calc(1rem+0.5rem)] w-px bg-border sm:left-[calc(1rem+0.75rem)]" />
              <span
                aria-hidden
                className={cn(
                  "relative z-10 mt-3 flex size-8 items-center justify-center rounded-full text-sm font-semibold tabular-nums transition-colors duration-200",
                  s.done
                    ? "bg-emerald-600 text-white"
                    : expanded
                      ? "bg-foreground text-background"
                      : "border bg-card text-muted-foreground",
                )}
              >
                {s.done ? <Check className="size-4" strokeWidth={3} /> : i + 1}
              </span>
              <div className="min-w-0 pb-2">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`launch-${s.key}`}
                  onClick={() => setPicked(expanded ? "" : s.key)}
                  className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className={cn("font-medium", s.done && !expanded && "text-muted-foreground")}>{s.title}</span>
                  {s.done && <span className="text-sm text-muted-foreground">{s.result}</span>}
                </button>
                {expanded && (
                  <div
                    id={`launch-${s.key}`}
                    className="grid max-w-2xl gap-3 pb-3 text-sm text-pretty text-muted-foreground duration-200 animate-in fade-in"
                  >
                    {s.body}
                  </div>
                )}
              </div>
            </li>
          );
        })}
        <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-2 sm:px-3">
          <span
            aria-hidden
            className="relative z-10 mt-3 flex size-8 items-center justify-center rounded-full border border-dashed bg-card text-sm font-semibold text-muted-foreground"
          >
            5
          </span>
          <p className="flex min-h-14 items-center py-2 text-muted-foreground">
            ¡Listo para que {city} conozca {merchantName}!
          </p>
        </li>
      </ol>
    </section>
  );
}

/** Pasos que faltan, junto a «Mi comercio» en el menú: los del servidor más los avisos de este dispositivo. */
export function LaunchNavCount({ serverPending }: { serverPending: number }) {
  const { alertsOn } = useDeviceAlerts();
  const pending = serverPending + (alertsOn ? 0 : 1);
  if (pending === 0) return null;
  return (
    <span
      className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-xs font-semibold text-white tabular-nums md:group-data-[collapsed=true]/sidebar:absolute md:group-data-[collapsed=true]/sidebar:top-0.5 md:group-data-[collapsed=true]/sidebar:right-0.5 md:group-data-[collapsed=true]/sidebar:size-2 md:group-data-[collapsed=true]/sidebar:min-w-0 md:group-data-[collapsed=true]/sidebar:p-0 md:group-data-[collapsed=true]/sidebar:text-[0px]"
      aria-label={`${pending} ${pending === 1 ? "paso pendiente" : "pasos pendientes"} para poner tu comercio en marcha`}
    >
      {pending}
    </span>
  );
}
