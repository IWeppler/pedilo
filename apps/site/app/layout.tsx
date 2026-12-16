import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk } from "next/font/google";

import { SITE_URL } from "@/lib/config";

import "./globals.css";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"] });
const text = Hanken_Grotesk({ variable: "--font-text", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Voyya: pedí a los comercios de Tostado", template: "%s | Voyya" },
  description: "La app para pedir comida, helado y lo del súper a los comercios de Tostado. Dejanos tus datos y te avisamos cuando abra.",
  openGraph: { siteName: "Voyya", locale: "es_AR", type: "website" },
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-AR" className={`${display.variable} ${text.variable}`}>
      <body>
        <a className="skip" href="#contenido">
          Ir al contenido
        </a>
        {children}
      </body>
    </html>
  );
}
