import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "Contanos de tu comercio", description: "Un cuestionario corto para comercios de Tostado. Calculás cuánto dejás de vender por mes." };

export default function MerchantSurveyPage() {
  return <SurveyPage audience="MERCHANT" title="Contanos de tu comercio" text="Son dos minutos." />;
}
