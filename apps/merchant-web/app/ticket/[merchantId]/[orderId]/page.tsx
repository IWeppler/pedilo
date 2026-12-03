import { formatARS } from "@pedilo/domain";
import { formatDateTime, formatSlot } from "@pedilo/web-utils";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { merchantCall } from "@/lib/api";

import { PrintBar } from "./print-bar";

/**
 * Ticket para la bolsa (impresora térmica de 80 mm). Va fuera del panel para que no se imprima
 * el menú: abre, se imprime solo y se cierra la pestaña.
 */
export default function TicketPage({ params }: PageProps<"/ticket/[merchantId]/[orderId]">) {
  return (
    <Suspense fallback={null}>
      <Ticket params={params} />
    </Suspense>
  );
}

async function Ticket({ params }: Pick<PageProps<"/ticket/[merchantId]/[orderId]">, "params">) {
  const { merchantId, orderId } = await params;
  const find = async (scope: "active" | "done") =>
    (
      await merchantCall(
        (api) => api.GET("/v1/merchants/{merchantId}/orders", { params: { path: { merchantId }, query: { scope } } }),
        { notFoundOn404: true },
      )
    ).find((o) => o.id === orderId);
  const o = (await find("active")) ?? (await find("done"));
  if (!o) notFound();

  const cash = o.paymentMethod === "CASH" && o.paymentStatus === "PENDING";
  const change = cash && o.cashPaysWithMinor !== null && o.cashPaysWithMinor > o.totalMinor ? o.cashPaysWithMinor - o.totalMinor : 0;

  return (
    <>
      <style>{`
        @page { size: 80mm auto; margin: 0; }
        @media print { body { background: #fff; } }
      `}</style>
      <PrintBar />
      <article className="mx-auto w-[72mm] bg-white px-[3mm] py-[4mm] font-sans text-[12px] leading-snug text-black print:mx-0">
        <header className="border-b border-dashed border-black pb-2 text-center">
          <p className="text-[11px]">{o.merchant.name}</p>
          <p className="font-mono text-[28px] leading-none font-bold">{o.code}</p>
          <p className="mt-1 text-[16px] font-bold">{o.fulfillmentType === "PICKUP" ? "Retira en el local" : "Envío a domicilio"}</p>
          {o.scheduledFor && <p className="text-[13px] font-bold">Para las {formatSlot(o.scheduledFor)}</p>}
        </header>

        <section className="border-b border-dashed border-black py-2">
          <p className="text-[14px] font-bold">{o.customer.name}</p>
          <p>{o.customer.phone}</p>
          {o.delivery && (
            <p className="mt-1 text-[13px] font-semibold">
              {o.delivery.addressLine}
              {o.delivery.addressNotes && <span className="block font-normal">{o.delivery.addressNotes}</span>}
            </p>
          )}
        </section>

        <ul className="border-b border-dashed border-black py-2">
          {o.items.map((item) => {
            const extras = [
              ...item.comboItems.map((c) => `${c.quantity > 1 ? `${c.quantity}× ` : ""}${c.name}`),
              ...item.options.map((op) => `${op.quantity > 1 ? `${op.quantity}× ` : ""}${op.name}`),
            ];
            return (
              <li key={item.id} className="py-0.5">
                <p className="flex justify-between gap-2">
                  <span className="font-bold">
                    {item.quantity}× {item.productName}
                    {item.variantName && ` (${item.variantName})`}
                  </span>
                  <span className="tabular-nums">{formatARS(item.totalMinor)}</span>
                </p>
                {extras.length > 0 && <p className="pl-3">{extras.join(", ")}</p>}
                {item.notes && <p className="pl-3 italic">«{item.notes}»</p>}
              </li>
            );
          })}
        </ul>

        {o.notes && <p className="border-b border-dashed border-black py-2">Nota: «{o.notes}»</p>}

        <section className="py-2">
          {o.deliveryFeeMinor > 0 && (
            <p className="flex justify-between">
              <span>Envío</span>
              {/* Envío gratis del comercio: que quien entrega vea que el envío no se cobra. */}
              <span className="tabular-nums">{o.promotion?.freeDelivery ? "Gratis" : formatARS(o.deliveryFeeMinor)}</span>
            </p>
          )}
          {(o.promotion?.freeDelivery ? 0 : o.discountMinor) + o.platformDiscountMinor > 0 && (
            <p className="flex justify-between">
              <span>Descuentos</span>
              <span className="tabular-nums">−{formatARS((o.promotion?.freeDelivery ? 0 : o.discountMinor) + o.platformDiscountMinor)}</span>
            </p>
          )}
          {o.serviceFeeMinor > 0 && (
            <p className="flex justify-between">
              <span>Tarifa de servicio</span>
              <span className="tabular-nums">{formatARS(o.serviceFeeMinor)}</span>
            </p>
          )}
          <p className="flex justify-between text-[15px] font-bold">
            <span>Total</span>
            <span className="tabular-nums">{formatARS(o.totalMinor)}</span>
          </p>
          {/* Lo que tiene que hacer quien entrega: cobrar o no. */}
          <p className="mt-2 border-2 border-black py-1 text-center text-[15px] font-bold">
            {cash ? `Cobrar ${formatARS(o.totalMinor)} en efectivo` : o.paymentStatus === "APPROVED" ? "Pagado" : "Pago a confirmar: no cobrar"}
          </p>
          {change > 0 && (
            <p className="mt-1 text-center font-semibold">
              Paga con {formatARS(o.cashPaysWithMinor!)}: llevar {formatARS(change)} de vuelto
            </p>
          )}
          {o.ageConfirmed && <p className="mt-1 text-center font-bold">Productos +18: pedir DNI</p>}
        </section>

        <footer className="border-t border-dashed border-black pt-2 text-center text-[10px]">
          {formatDateTime(o.createdAt)} · Pedido por Pedilo
        </footer>
      </article>
    </>
  );
}
