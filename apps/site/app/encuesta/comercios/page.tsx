import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "¿Cuántos pedidos se te escapan?", description: "Un cuestionario corto para comercios de Tostado. Calculás cuánto dejás de vender por mes." };

export default function MerchantSurveyPage() {
  return <SurveyPage audience="MERCHANT" title="¿Cuántos pedidos se te escapan?" text="Son unos tres minutos. Con tus propios números calculás cuánto dejás de vender por mes." />;
}
