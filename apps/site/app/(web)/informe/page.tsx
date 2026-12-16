import type { Metadata } from "next";

import { SponsorReport } from "@/components/sponsor-report";

/** Informe privado (ADR 0087). El token va después del «#»: no llega a los registros del servidor. */
export const metadata: Metadata = { title: "Informe", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ReportPage() {
  return <SponsorReport />;
}
