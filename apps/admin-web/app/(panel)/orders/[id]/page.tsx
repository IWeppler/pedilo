import { ApiError } from "@pedilo/api-client";
import { CLAIM_REASON_LABELS, CLAIM_STATUS_LABELS, DELIVERY_STATUS_LABELS, formatARS, isOrderFinal, ORDER_STATUS_LABELS } from "@pedilo/domain";
import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { notFound } from "next/navigation";
import { type ReactNode, Suspense } from "react";

import { AutoRefresh } from "@/components/auto-refresh";
import { CopyButton } from "@/components/copy-button";
import { OrderStatusBadge } from "@/components/order-status-badge";
import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { ACTOR_LABELS, FULFILLMENT_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, whatsappHref } from "@/lib/orders";

import { CancelOrder } from "./cancel-order";
import { RememberOrder } from "./remember-order";

/** Un pedido entero para soporte (ADR 0102): qué pidió, a quién, cómo pagó, quién lo lleva y qué pasó. */
export default function AdminOrderPage({ params }: PageProps<"/orders/[id]">) {
  return (
    <Suspense fallback={<TableSkeleton rows={8} />}>
      <AdminOrder params={params} />
    </Suspense>
  );
}

const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/** Teléfono para llamar, abrir WhatsApp o copiar: soporte hace las tres cosas. */
function Phone({ phone }: { phone: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <a href={telHref(phone)} className="tabular-nums underline-offset-2 hover:underline">
        {phone}
      </a>
      <a href={whatsappHref(phone)} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
        WhatsApp
      </a>
      <CopyButton value={phone} label="Copiar teléfono" />
    </span>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

async function AdminOrder({ params }: { params: PageProps<"/orders/[id]">["params"] }) {
  const { id } = await params;
  const o = await adminCall((api) => api.GET("/v1/admin/orders/{orderId}", { params: { path: { orderId: id } } })).catch((err: unknown) => {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  });
  const final = isOrderFinal(o.status);
  const discounts = o.discountMinor + o.platformDiscountMinor;
  const d = o.dispatch;

  return (
    <>
      <PageHeader
        title={`Pedido ${o.code}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} />
            <Link href={`/merchants/${o.merchant.id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
              {o.merchant.name}
            </Link>
            <span>
              {o.city ? `en ${o.city.name}, ` : ""}hecho el {formatDateTime(o.createdAt)}
            </span>
          </span>
        }
        actions={
          <>
            <CopyButton value={o.code} label="Copiar código" />
            <Link href="/orders" className={buttonVariants({ variant: "outline" })}>
              Volver
            </Link>
          </>
        }
      />
      <RememberOrder id={o.id} code={o.code} merchant={o.merchant.name} customer={o.customer.name} />
      {/* En curso: se actualiza solo mientras hablás con el cliente o el comercio. */}
      {!final && <AutoRefresh />}

      {o.statusReason && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
          <span className="font-medium">Motivo: </span>
          {o.statusReason}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Qué pidió</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 text-sm">
              <ul className="grid gap-3">
                {o.items.map((i) => (
                  <li key={i.id} className="flex justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {i.quantity} × {i.productName}
                        {i.variantName && <span className="font-normal text-muted-foreground"> ({i.variantName})</span>}
                      </p>
                      {i.options.length > 0 && <p className="text-muted-foreground">{i.options.map((op) => (op.quantity > 1 ? `${op.quantity} × ${op.name}` : op.name)).join(", ")}</p>}
                      {i.comboItems.length > 0 && <p className="text-muted-foreground">Trae {i.comboItems.map((c) => `${c.quantity} × ${c.name}`).join(", ")}</p>}
                      {i.notes && <p className="text-muted-foreground italic">«{i.notes}»</p>}
                    </div>
                    <span className="shrink-0 tabular-nums">{formatARS(i.totalMinor)}</span>
                  </li>
                ))}
              </ul>
              {o.notes && <p className="rounded-md bg-muted px-3 py-2">Nota del cliente: {o.notes}</p>}
              <dl className="grid gap-1 border-t pt-3 tabular-nums">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Subtotal</dt>
                  <dd>{formatARS(o.subtotalMinor)}</dd>
                </div>
                {discounts > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">
                      Descuentos
                      {[o.promotion && `${o.promotion.label} del comercio`, o.platformPromotion && `${o.platformPromotion.label} de Voyya`].filter(Boolean).length > 0 &&
                        ` (${[o.promotion && `${o.promotion.label} del comercio`, o.platformPromotion && `${o.platformPromotion.label} de Voyya`].filter(Boolean).join(", ")})`}
                    </dt>
                    <dd>−{formatARS(discounts)}</dd>
                  </div>
                )}
                {o.fulfillmentType === "DELIVERY" && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Envío</dt>
                    <dd>{formatARS(o.deliveryFeeMinor)}</dd>
                  </div>
                )}
                {o.serviceFeeMinor > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Tarifa de servicio</dt>
                    <dd>{formatARS(o.serviceFeeMinor)}</dd>
                  </div>
                )}
                <div className="flex justify-between text-base font-semibold">
                  <dt>Total</dt>
                  <dd>{formatARS(o.totalMinor)}</dd>
                </div>
                {o.commission && (
                  <div className="flex justify-between text-muted-foreground">
                    <dt>Comisión Voyya</dt>
                    <dd>{formatARS(o.commission.amountMinor)}</dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Qué pasó</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="grid gap-3 border-l pl-4 text-sm">
                {[...o.events]
                  .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                  .map((e) => (
                    <li key={`${e.createdAt}-${e.toStatus}`} className="relative">
                      <span aria-hidden className="absolute top-1.5 -left-[1.3rem] size-2 rounded-full bg-foreground/40" />
                      <p>
                        <span className="font-medium">{ORDER_STATUS_LABELS[e.toStatus]}</span>{" "}
                        <span className="text-muted-foreground">
                          · {ACTOR_LABELS[e.actorType] ?? e.actorType}, {formatDateTime(e.createdAt)}
                        </span>
                      </p>
                      {e.reason && <p className="text-muted-foreground">{e.reason}</p>}
                    </li>
                  ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Cliente</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="text-sm">
                <Row label="Nombre">{o.customer.name}</Row>
                <Row label="Teléfono">
                  <Phone phone={o.customer.phone} />
                </Row>
                {o.recipient && (
                  <Row label="Recibe">
                    {o.recipient.name}
                    <br />
                    <Phone phone={o.recipient.phone} />
                  </Row>
                )}
                <Row label={FULFILLMENT_LABELS[o.fulfillmentType] ?? "Entrega"}>
                  {o.delivery ? (
                    <>
                      {o.delivery.addressLine}
                      <span className="text-muted-foreground"> ({o.delivery.zoneName})</span>
                      {o.delivery.addressNotes && <span className="block text-muted-foreground">{o.delivery.addressNotes}</span>}
                    </>
                  ) : (
                    `En ${o.branch.name}, ${o.branch.address}`
                  )}
                </Row>
                {o.scheduledFor && <Row label="Programado">{formatDateTime(o.scheduledFor)}</Row>}
                {o.eta && !final && (
                  <Row label="Llega">
                    {new Date(o.eta.from).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })} a{" "}
                    {new Date(o.eta.to).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
                    {o.eta.late && <span className="text-destructive"> · atrasado</span>}
                  </Row>
                )}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Pago</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="text-sm">
                <Row label="Cómo">{PAYMENT_METHOD_LABELS[o.paymentMethod]}</Row>
                <Row label="Estado">{PAYMENT_STATUS_LABELS[o.paymentStatus] ?? o.paymentStatus}</Row>
                {o.cashPaysWithMinor !== null && <Row label="Paga con">{formatARS(o.cashPaysWithMinor)}</Row>}
                {o.paymentConfirmedAt && <Row label="Confirmó el comercio">{formatDateTime(o.paymentConfirmedAt)}</Row>}
                {o.transferReceipt && (
                  <Row label="Comprobante">
                    <a href={o.transferReceipt.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                      Ver comprobante
                    </a>
                  </Row>
                )}
              </dl>
            </CardContent>
          </Card>

          {o.fulfillmentType === "DELIVERY" && (
            <Card>
              <CardHeader>
                <CardTitle>Reparto</CardTitle>
                {!d && <CardDescription>Sin repartidor de Voyya: lo lleva el comercio por su cuenta.</CardDescription>}
              </CardHeader>
              {d && (
                <CardContent>
                  <dl className="text-sm">
                    <Row label="Estado">{DELIVERY_STATUS_LABELS[d.status as keyof typeof DELIVERY_STATUS_LABELS] ?? d.status}</Row>
                    <Row label="Repartidor">
                      {d.courier ? (
                        <>
                          {d.courier.name}
                          <br />
                          <Phone phone={d.courier.phone} />
                        </>
                      ) : (
                        <span className="text-muted-foreground">Todavía nadie</span>
                      )}
                    </Row>
                    <Row label="Le paga">{formatARS(d.courierFeeMinor + d.tipMinor)}</Row>
                    {d.cashToCollectMinor > 0 && <Row label="Cobra">{formatARS(d.cashToCollectMinor)} en efectivo</Row>}
                    {d.assignedAt && <Row label="Lo tomó">{formatDateTime(d.assignedAt)}</Row>}
                    {d.pickedUpAt && <Row label="Lo retiró">{formatDateTime(d.pickedUpAt)}</Row>}
                    {d.deliveredAt && <Row label="Lo entregó">{formatDateTime(d.deliveredAt)}</Row>}
                    {d.statusReason && <Row label="Motivo">{d.statusReason}</Row>}
                  </dl>
                </CardContent>
              )}
            </Card>
          )}

          {o.claims.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Reclamos</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="grid gap-2 text-sm">
                  {o.claims.map((c) => (
                    <li key={c.id}>
                      <Link href={`/claims/${c.id}`} className="font-medium underline-offset-2 hover:underline">
                        {CLAIM_REASON_LABELS[c.reason as keyof typeof CLAIM_REASON_LABELS] ?? c.reason}
                      </Link>{" "}
                      <span className="text-muted-foreground">
                        · {CLAIM_STATUS_LABELS[c.status as keyof typeof CLAIM_STATUS_LABELS] ?? c.status}, {formatDateTime(c.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {!final && (
            <Card>
              <CardHeader>
                <CardTitle>Cancelar a pedido del comercio</CardTitle>
                <CardDescription>Pasados 5 minutos de aceptado, el comercio ya no puede cancelar solo. Si te lo pide, hacelo acá.</CardDescription>
              </CardHeader>
              <CardContent>
                <CancelOrder orderId={o.id} merchantId={o.merchant.id} code={o.code} />
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
