import type { MerchantOrder as Order } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { formatDateTime, formatSlot } from "@pedilo/web-utils";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { merchantCall } from "@/lib/api";
import { cn } from "@/lib/utils";

import { PrintBar } from "./print-bar";

type Kind = "kitchen" | "ticket" | "both";
type Width = "58" | "80";

/**
 * Hojas para la impresora térmica (58 u 80 mm), fuera del panel para que no se imprima el menú:
 * - **Comanda** para la cocina: sin precios, letra grande, lo que hay que preparar.
 * - **Ticket** para la bolsa: quién, adónde, qué lleva, cuánto y si hay que cobrar.
 * El panel la carga en un iframe oculto (`embed=1`) y la imprime desde ahí. Abierta sola, sigue
 * funcionando con su botón de imprimir.
 */
export default function TicketPage({ params, searchParams }: PageProps<"/ticket/[merchantId]/[orderId]">) {
  return (
    <Suspense fallback={null}>
      <Sheets params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Sheets({ params, searchParams }: Pick<PageProps<"/ticket/[merchantId]/[orderId]">, "params" | "searchParams">) {
  const [{ merchantId, orderId }, query] = await Promise.all([params, searchParams]);
  const kind: Kind = query.kind === "kitchen" || query.kind === "both" ? query.kind : "ticket";
  const width: Width = query.w === "58" ? "58" : "80";
  const embed = query.embed === "1";

  const find = async (scope: "active" | "done") =>
    (
      await merchantCall(
        (api) => api.GET("/v1/merchants/{merchantId}/orders", { params: { path: { merchantId }, query: { scope } } }),
        { notFoundOn404: true },
      )
    ).find((o) => o.id === orderId);
  const o = (await find("active")) ?? (await find("done"));
  if (!o) notFound();

  const narrow = width === "58";
  const sheet = cn(
    "mx-auto bg-white font-sans leading-snug text-black print:mx-0",
    // Área útil de cada rollo: 48 mm en el de 58 y 72 mm en el de 80.
    narrow ? "w-[48mm] px-[1mm] py-[3mm] text-[11px]" : "w-[72mm] px-[3mm] py-[4mm] text-[12px]",
  );

  return (
    <>
      <style>{`
        @page { size: ${width}mm auto; margin: 0; }
        @media print { body { background: #fff; } }
        .page-break { break-after: page; }
      `}</style>
      {!embed && <PrintBar />}
      <div data-print-ready>
        {(kind === "kitchen" || kind === "both") && (
          <article className={cn(sheet, kind === "both" && "page-break")}>
            <KitchenSheet o={o} narrow={narrow} />
          </article>
        )}
        {(kind === "ticket" || kind === "both") && (
          <article className={sheet}>
            <BagTicket o={o} narrow={narrow} />
          </article>
        )}
      </div>
    </>
  );
}

const totalUnits = (o: Order) => o.items.reduce((n, i) => n + i.quantity, 0);
const unitsLabel = (n: number) => (n === 1 ? "1 producto" : `${n} productos`);

/** «14:05», hora de Argentina. */
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));

/** Lo que va debajo de cada producto, una cosa por renglón: partes del combo y opciones. */
function extrasOf(item: Order["items"][number]) {
  return [
    ...item.comboItems.map((c) => ({ quantity: c.quantity, name: c.name })),
    ...item.options.map((op) => ({ quantity: op.quantity, name: op.name })),
  ];
}

/** Retira o envío, marcado con borde: en la térmica los fondos negros no siempre salen. */
function Fulfillment({ o, narrow }: { o: Order; narrow: boolean }) {
  return (
    <p className={cn("border-2 border-black px-1 text-center font-black uppercase", narrow ? "text-[15px]" : "text-[18px]")}>
      {o.fulfillmentType === "PICKUP" ? "Retira en el local" : "Envío"}
    </p>
  );
}

function KitchenSheet({ o, narrow }: { o: Order; narrow: boolean }) {
  const accepted = o.events.find((e) => e.toStatus === "ACCEPTED");
  return (
    <>
      <header className="grid gap-1 border-b-2 border-black pb-2 text-center">
        <p className="text-[10px] font-semibold tracking-widest uppercase">Comanda</p>
        <p className={cn("font-mono leading-none font-black", narrow ? "text-[30px]" : "text-[38px]")}>{o.code}</p>
        <Fulfillment o={o} narrow={narrow} />
        {o.scheduledFor ? (
          <p className={cn("font-black", narrow ? "text-[14px]" : "text-[16px]")}>Para las {formatSlot(o.scheduledFor)}</p>
        ) : (
          accepted && <p className="font-semibold">Aceptado {timeOf(accepted.createdAt)}</p>
        )}
        <p className={cn("font-bold", narrow ? "text-[13px]" : "text-[15px]")}>{o.customer.name}</p>
      </header>

      <ul>
        {o.items.map((item) => (
          <li key={item.id} className="border-b border-dashed border-black py-1.5">
            <p className={cn("font-black", narrow ? "text-[15px]" : "text-[18px]")}>
              {item.quantity}× {item.productName}
              {item.variantName && ` (${item.variantName})`}
            </p>
            {extrasOf(item).map((x, i) => (
              <p key={i} className={cn("pl-4 font-semibold", narrow ? "text-[12px]" : "text-[14px]")}>
                {x.quantity}× {x.name}
              </p>
            ))}
            {item.notes && (
              <p className={cn("mt-0.5 pl-4 font-bold italic", narrow ? "text-[13px]" : "text-[15px]")}>«{item.notes}»</p>
            )}
          </li>
        ))}
      </ul>

      {o.notes && (
        <p className={cn("mt-2 border-2 border-black p-1 font-bold", narrow ? "text-[13px]" : "text-[15px]")}>
          Nota: «{o.notes}»
        </p>
      )}

      <footer className="mt-2 flex justify-between gap-2 text-[11px] font-semibold">
        <span>{unitsLabel(totalUnits(o))}</span>
        <span>{o.merchant.name}</span>
      </footer>
    </>
  );
}

function BagTicket({ o, narrow }: { o: Order; narrow: boolean }) {
  const cash = o.paymentMethod === "CASH" && o.paymentStatus === "PENDING";
  const change = cash && o.cashPaysWithMinor !== null && o.cashPaysWithMinor > o.totalMinor ? o.cashPaysWithMinor - o.totalMinor : 0;
  const merchantDiscount = o.promotion?.freeDelivery ? 0 : o.discountMinor;
  const discounts = merchantDiscount + o.platformDiscountMinor;

  return (
    <>
      <header className="grid gap-1 border-b-2 border-black pb-2 text-center">
        <p className="text-[11px] font-semibold">{o.merchant.name}</p>
        <p className={cn("font-mono leading-none font-black", narrow ? "text-[26px]" : "text-[32px]")}>{o.code}</p>
        <Fulfillment o={o} narrow={narrow} />
        {o.scheduledFor && <p className="text-[13px] font-bold">Para las {formatSlot(o.scheduledFor)}</p>}
      </header>

      <section className="border-b-2 border-black py-2">
        <p className="text-[10px] font-semibold uppercase">Cliente</p>
        <p className={cn("leading-tight font-black", narrow ? "text-[16px]" : "text-[20px]")}>{o.customer.name}</p>
        {o.customer.phone && <p className="font-semibold">{o.customer.phone}</p>}
        {o.recipient && (
          <p className="font-semibold">
            Recibe {o.recipient.name}
            {o.recipient.phone && ` · ${o.recipient.phone}`}
          </p>
        )}
        {o.delivery && (
          <p className={cn("mt-1 font-bold", narrow ? "text-[12px]" : "text-[14px]")}>
            {o.delivery.addressLine}
            {o.delivery.addressNotes && <span className="block font-semibold">{o.delivery.addressNotes}</span>}
          </p>
        )}
      </section>

      <ul>
        {o.items.map((item) => (
          <li key={item.id} className="border-b border-dashed border-black py-1.5">
            <p className="flex justify-between gap-2">
              <span className={cn("font-bold", narrow ? "text-[12px]" : "text-[14px]")}>
                {item.quantity}× {item.productName}
                {item.variantName && ` (${item.variantName})`}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{formatARS(item.totalMinor)}</span>
            </p>
            {extrasOf(item).map((x, i) => (
              <p key={i} className="pl-4">
                {x.quantity}× {x.name}
              </p>
            ))}
            {item.notes && <p className="mt-0.5 pl-4 font-semibold italic">«{item.notes}»</p>}
          </li>
        ))}
      </ul>

      {o.notes && <p className="border-b border-dashed border-black py-1.5 font-semibold">Nota: «{o.notes}»</p>}

      <section className="grid gap-0.5 py-2">
        <p className="flex justify-between font-semibold">
          <span>{unitsLabel(totalUnits(o))}</span>
          <span className="tabular-nums">{formatARS(o.subtotalMinor)}</span>
        </p>
        {o.deliveryFeeMinor > 0 && (
          <p className="flex justify-between">
            <span>Envío</span>
            {/* Envío gratis del comercio: que quien entrega vea que el envío no se cobra. */}
            <span className="tabular-nums">{o.promotion?.freeDelivery ? "Gratis" : formatARS(o.deliveryFeeMinor)}</span>
          </p>
        )}
        {discounts > 0 && (
          <p className="flex justify-between">
            <span>Descuentos</span>
            <span className="tabular-nums">−{formatARS(discounts)}</span>
          </p>
        )}
        {o.serviceFeeMinor > 0 && (
          <p className="flex justify-between">
            <span>Tarifa de servicio</span>
            <span className="tabular-nums">{formatARS(o.serviceFeeMinor)}</span>
          </p>
        )}
        <p className={cn("mt-1 flex justify-between border-t-2 border-black pt-1 font-black", narrow ? "text-[15px]" : "text-[17px]")}>
          <span>Total</span>
          <span className="tabular-nums">{formatARS(o.totalMinor)}</span>
        </p>
        {/* Lo que tiene que hacer quien entrega: cobrar o no. */}
        <p className={cn("mt-2 border-2 border-black py-1 text-center font-black", narrow ? "text-[13px]" : "text-[15px]")}>
          {cash ? `Cobrar ${formatARS(o.totalMinor)} en efectivo` : o.paymentStatus === "APPROVED" ? "Pagado" : "Pago a confirmar: no cobrar"}
        </p>
        {change > 0 && (
          <p className="mt-1 text-center font-bold">
            Paga con {formatARS(o.cashPaysWithMinor!)}: llevar {formatARS(change)} de vuelto
          </p>
        )}
        {o.ageConfirmed && <p className="mt-1 text-center font-black">Productos +18: pedir DNI</p>}
      </section>

      <footer className="border-t border-dashed border-black pt-2 text-center text-[10px]">
        {formatDateTime(o.createdAt)} · Pedido por Pedilo
      </footer>
    </>
  );
}
