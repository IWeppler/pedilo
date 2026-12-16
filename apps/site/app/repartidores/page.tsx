import type { Metadata } from "next";

import { AudiencePage } from "@/components/audience-page";

export const metadata: Metadata = {
  title: "Para repartidores",
  description: "Repartí en Tostado cuando quieras y sabé cuánto cobrás antes de aceptar cada envío.",
};

export default function CouriersPage() {
  return (
    <AudiencePage
      audience="COURIER"
      title="Sabés cuánto cobrás antes de salir"
      lead="Los comercios de Tostado publican sus envíos en la app. Vos elegís cuáles llevar."
      cta="Anotarme para repartir"
      factsTitle="Cómo es repartir con Voyya"
      facts={[
        ["Elegís cada envío", "Antes de aceptar ves de dónde sale, a qué zona va y cuánto te pagan."],
        ["Ponés tu mínimo", "Los envíos que pagan menos no te aparecen."],
        ["Trabajás cuando querés", "Desde la app te ponés disponible o dejás de estarlo. No hay turnos."],
        ["Cobrás directo del comercio", "La app te muestra lo que generaste y la cuenta con cada uno."],
      ]}
      formTitle="Anotate para repartir"
      formText="Te escribimos antes de abrir para que termines el registro en la app. Aprobamos a cada repartidor antes de que empiece."
    />
  );
}
