import type { Metadata } from "next";

import { SurveyPage } from "@/components/survey-page";

export const metadata: Metadata = { title: "¿Querés repartir?", description: "Contanos cómo te movés y cuándo podrías repartir con Voyya." };

export default function CourierSurveyPage() {
  return <SurveyPage audience="COURIER" title="¿Querés repartir?" text="Contanos cómo te movés y cuándo podrías. Te escribimos antes de abrir." />;
}
