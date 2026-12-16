import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "¿Cuántos pedidos se te escapan?", description: "Un cuestionario corto para comercios de Tostado. Calculás cuánto dejás de vender por mes." };

export default function MerchantSurveyPage() {
  return <SurveyPage audience="MERCHANT" title="¿Cuántos pedidos perdés?" text="En tres minutos lo sabés en pesos." />;
}
