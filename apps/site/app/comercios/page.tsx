import type { Metadata } from "next";

import { AudiencePage } from "@/components/audience-page";

export const metadata: Metadata = {
  title: "Para comercios",
  description: "Recibí pedidos de Tostado en tu celular. Mandanos fotos de tu menú y lo cargamos nosotros.",
};

export default function MerchantsPage() {
  return (
    <AudiencePage
      audience="MERCHANT"
      title="Que te encuentren, te pidan y no anotes nada"
      lead="Voyya junta a los comercios de Tostado en una app. Para empezar, mandanos fotos de tu menú: lo cargamos nosotros."
      cta="Sumar mi comercio"
      factsTitle="Cómo trabajás con Voyya"
      facts={[
        ["Cuánto cuesta", "El primer mes es gratis. El precio lo estamos definiendo con los comercios de Tostado y te lo decimos antes de empezar."],
        ["La venta la cobrás vos", "El cliente te paga directo, por Mercado Pago, en efectivo o por transferencia."],
        ["Vos decidís qué entra", "Aceptás cada pedido. Si la cocina no da abasto, pausás el local o avisás que hay demora."],
        ["Repartís a tu manera", "Con tu propio repartidor, con los de Voyya o solo con retiro en el local."],
        ["Tu menú lo cargamos nosotros", "Mandanos fotos de la carta. Si preferís hacerlo vos, le sacás una foto y el sistema arma el menú para que lo revises. Después cambiás precios y disponibilidad cuando quieras."],
      ]}
      formTitle="Sumá tu comercio"
      formText="Te llamamos, te mostramos el panel y respondemos tus dudas. Completar el formulario no te compromete a nada."
    />
  );
}
