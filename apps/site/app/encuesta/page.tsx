import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "¿Qué pedirías en Tostado?", description: "Contanos qué pedirías por Voyya. Son dos minutos." };

export default function CustomerSurveyPage() {
  return <SurveyPage audience="CUSTOMER" title="¿Qué pedirías en Tostado?" text="Con tus respuestas elegimos a qué comercios sumar primero." />;
}
