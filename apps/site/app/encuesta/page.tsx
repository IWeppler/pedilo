import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "¿Cómo pedís en Tostado?", description: "Contanos cómo pedís hoy. Son dos minutos y no hace falta dejar tus datos." };

export default function CustomerSurveyPage() {
  return <SurveyPage audience="CUSTOMER" title="¿Cómo pedís en Tostado?" text="Son dos minutos. Con tus respuestas elegimos a qué comercios sumar primero." />;
}
