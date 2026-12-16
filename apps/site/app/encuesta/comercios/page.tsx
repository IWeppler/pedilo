import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "Contanos de tu comercio", description: "Dejanos tus datos y te mostramos cómo funciona Voyya." };

export default function MerchantSurveyPage() {
  return <SurveyPage audience="MERCHANT" title="Contanos de tu comercio" text="Te llamamos y te mostramos cómo funciona. No te compromete a nada." />;
}
