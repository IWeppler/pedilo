import { adminCall } from "@/lib/api";

import { Kpi, KpiRow, num, pct, Section, type TabProps } from "./parts";
import { SortableTable } from "./sortable-table";

const dateFmt = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", timeZone: "America/Argentina/Buenos_Aires" });
const day = (iso: string) => dateFmt.format(new Date(iso));

const SENDER = { CUSTOMER: "Cliente", MERCHANT: "Comercio", COURIER: "Repartidor" } as const;
const SIGNAL = { PHONE: "Teléfono", ADDRESS: "Dirección" } as const;
const KIND: Record<"PHONE" | "EMAIL" | "LINK" | "HANDLE", [string, string]> = {
  PHONE: ["teléfono", "teléfonos"],
  EMAIL: ["mail", "mails"],
  LINK: ["link", "links"],
  HANDLE: ["usuario", "usuarios"],
};
/** «3 teléfonos, 1 link»: qué intentó pasar, sin el dato. */
const kindsLabel = (k: Record<keyof typeof KIND, number>) =>
  (Object.keys(KIND) as (keyof typeof KIND)[])
    .filter((x) => k[x] > 0)
    .map((x) => `${k[x]} ${KIND[x][k[x] === 1 ? 0 : 1]}`)
    .join(", ") || "—";

export async function TrustTab({ query, toolbar }: TabProps) {
  const r = await adminCall((api) => api.GET("/v1/admin/reports/trust", { params: { query } }));

  return (
    <>
      {toolbar(r)}
      <p className="text-sm text-muted-foreground">
        Señales para revisar a mano. No acusan a nadie: ordenan dónde mirar primero. Cada lista muestra hasta 50 filas, de la señal más fuerte a
        la más débil.
      </p>

      <KpiRow>
        <Kpi
          label="Mensajes con datos tapados"
          value={num(r.chat.hidden)}
          hint={`${pct(r.chat.messages > 0 ? r.chat.hidden / r.chat.messages : null)} de ${num(r.chat.messages)} mensajes`}
        />
        <Kpi label="Clientes que dejaron de pedir" value={num(r.quietRegulars.length)} hint="Frecuentes de un comercio, sin pedidos en el período" />
        <Kpi label="Promos desde varias cuentas" value={num(r.sharedPromotions.length)} hint="Mismo teléfono o dirección" />
        <Kpi label="Contracargos" value={num(r.payments.chargebacks.length)} hint={`${num(r.payments.repeatedRejections.length)} clientes con 3 o más pagos rechazados`} />
      </KpiRow>

      <Section
        title="Datos de contacto en el chat"
        description="Quiénes escribieron un teléfono, un mail o un link (el chat los tapa antes de mandarlos). Muchos intentos pueden querer decir que buscan arreglar por fuera."
      >
        <SortableTable
          rowKey="key"
          initialSort="hidden"
          empty="Nadie intentó pasar datos de contacto en el período."
          columns={[
            { key: "name", label: "Quién", kind: "text" },
            { key: "kind", label: "Tipo", kind: "text" },
            { key: "detail", label: "Teléfono", kind: "text", className: "hidden md:table-cell" },
            { key: "hidden", label: "Tapados", kind: "number" },
            { key: "what", label: "Qué", kind: "text", className: "hidden lg:table-cell" },
            { key: "messages", label: "Mensajes", kind: "number", className: "hidden sm:table-cell" },
            { key: "orders", label: "Pedidos", kind: "number" },
          ]}
          rows={r.chat.senders.map((s) => ({
            key: `${s.kind}:${s.id}`,
            name: s.name,
            kind: SENDER[s.kind],
            detail: s.detail,
            hidden: s.hidden,
            what: kindsLabel(s.contactKinds),
            messages: s.messages,
            orders: s.orders,
          }))}
        />
      </Section>

      <Section
        title="Clientes frecuentes que dejaron de pedir"
        description="Le compraron 3 veces o más a un comercio en los 60 días anteriores al período y en el período no le pidieron nada. Más fuerte si siguen pidiendo en otros comercios o si pasaron datos por el chat."
      >
        <SortableTable
          rowKey="key"
          empty="Ningún cliente frecuente dejó de pedir en el período."
          columns={[
            { key: "customer", label: "Cliente", kind: "text" },
            { key: "phone", label: "Teléfono", kind: "text", className: "hidden md:table-cell" },
            { key: "merchant", label: "Comercio", kind: "text" },
            { key: "previousOrders", label: "Pedidos antes", kind: "number" },
            { key: "lastOrder", label: "Último", kind: "text", className: "hidden sm:table-cell" },
            { key: "elsewhere", label: "Pide en otros", kind: "text" },
            { key: "hiddenMessages", label: "Datos tapados", kind: "number" },
          ]}
          rows={r.quietRegulars.map((q) => ({
            key: `${q.customer.id}|${q.merchant.id}`,
            customer: q.customer.name,
            phone: q.customer.phone,
            merchant: q.merchant.name,
            previousOrders: q.previousOrders,
            lastOrder: day(q.lastOrderAt),
            elsewhere: q.orderedElsewhere ? "Sí" : "No",
            hiddenMessages: q.hiddenMessages,
          }))}
        />
      </Section>

      <Section
        title="Promos usadas desde varias cuentas"
        description="El mismo teléfono o la misma dirección usaron promos desde más de una cuenta en el período; por ejemplo, la bienvenida dos veces."
      >
        <SortableTable
          rowKey="key"
          empty="Ninguna promo se usó desde varias cuentas en el período."
          columns={[
            { key: "signal", label: "Coinciden en", kind: "text" },
            { key: "value", label: "Valor", kind: "text" },
            { key: "accounts", label: "Cuentas", kind: "number" },
            { key: "orders", label: "Pedidos", kind: "number" },
            { key: "discountMinor", label: "Descuento", kind: "money" },
            { key: "promotions", label: "Promos", kind: "text", className: "hidden lg:table-cell" },
          ]}
          rows={r.sharedPromotions.map((s) => ({
            key: `${s.signal}:${s.value}`,
            signal: SIGNAL[s.signal],
            value: s.value,
            accounts: s.accounts,
            orders: s.orders,
            discountMinor: s.discountMinor,
            promotions: s.promotions.join(", "),
          }))}
        />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Contracargos" description="Pagos que el cliente desconoció ante su banco.">
          <SortableTable
            rowKey="paymentId"
            empty="Sin contracargos en el período."
            columns={[
              { key: "code", label: "Pedido", kind: "text" },
              { key: "merchant", label: "Comercio", kind: "text" },
              { key: "customer", label: "Cliente", kind: "text", className: "hidden sm:table-cell" },
              { key: "amountMinor", label: "Monto", kind: "money" },
              { key: "date", label: "Fecha", kind: "text" },
            ]}
            rows={r.payments.chargebacks.map((c) => ({ ...c, date: day(c.at) }))}
          />
        </Section>

        <Section title="Pagos rechazados repetidos" description="Clientes con 3 o más pagos rechazados en el período: puede ser alguien probando tarjetas.">
          <SortableTable
            rowKey="key"
            initialSort="attempts"
            empty="Ningún cliente con rechazos repetidos."
            columns={[
              { key: "customer", label: "Cliente", kind: "text" },
              { key: "phone", label: "Teléfono", kind: "text", className: "hidden sm:table-cell" },
              { key: "attempts", label: "Rechazos", kind: "number" },
              { key: "orders", label: "Pedidos", kind: "number" },
              { key: "date", label: "Último", kind: "text" },
            ]}
            rows={r.payments.repeatedRejections.map((x) => ({
              key: x.customer.id,
              customer: x.customer.name,
              phone: x.customer.phone,
              attempts: x.attempts,
              orders: x.orders,
              date: day(x.lastAt),
            }))}
          />
        </Section>
      </div>
    </>
  );
}
