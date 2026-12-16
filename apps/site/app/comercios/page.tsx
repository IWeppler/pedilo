import { SERVICE_FEE_TEXT, SUBSCRIPTION_TEXT } from "@pedilo/domain";
import type { Metadata } from "next";

import { AudiencePage } from "@/components/audience-page";

export const metadata: Metadata = {
  title: "Para comercios",
  description: "Recibí pedidos de Tostado con una cuota fija por mes y sin comisión por pedido.",
};

export default function MerchantsPage() {
  return (
    <AudiencePage
      audience="MERCHANT"
      title="Más pedidos, sin comisión por cada uno"
      lead="Voyya junta a los comercios de Tostado en una app. Pagás una cuota fija por mes, vendas lo que vendas."
      cta="Sumar mi comercio"
      factsTitle="Cómo trabajás con Voyya"
      facts={[
        ["Cuánto cuesta", `${SUBSCRIPTION_TEXT} por mes, sin comisión por pedido. El primer mes es gratis. El cliente paga ${SERVICE_FEE_TEXT} de tarifa de servicio en cada pedido, además del envío.`],
        ["La venta la cobrás vos", "El cliente te paga directo, por Mercado Pago, en efectivo o por transferencia."],
        ["Vos decidís qué entra", "Aceptás cada pedido. Si la cocina no da abasto, pausás el local o avisás que hay demora."],
        ["Repartís a tu manera", "Con tu propio repartidor, con los de Voyya o solo con retiro en el local."],
        ["Cargás el menú una vez", "Desde una planilla o producto por producto. Después cambiás precios y disponibilidad cuando quieras."],
      ]}
      formTitle="Sumá tu comercio"
      formText="Te llamamos, te mostramos el panel y respondemos tus dudas. Completar el formulario no te compromete a nada."
    />
  );
}
