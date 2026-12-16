import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk } from "next/font/google";
import Image from "next/image";
import Link from "next/link";

import mark from "@/images/voyya-mark.svg";
import { PRIVACY_URL, SITE_URL } from "@/lib/config";

import "./globals.css";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"] });
const text = Hanken_Grotesk({ variable: "--font-text", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Voyya: pedí a los comercios de Tostado", template: "%s | Voyya" },
  description: "La app para pedir comida, helado y lo del súper a los comercios de Tostado. Dejanos tus datos y te avisamos cuando abra.",
  openGraph: { siteName: "Voyya", locale: "es_AR", type: "website" },
};

export const viewport: Viewport = { themeColor: "#003c3b" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-AR" className={`${display.variable} ${text.variable}`}>
      <body>
        <a className="skip" href="#contenido">
          Ir al contenido
        </a>
        <header className="fascia">
          <div className="wrap fascia-row">
            <Link href="/" className="logo">
              <Image src={mark} alt="" width={34} height={34} unoptimized />
              Voyya
            </Link>
            <nav aria-label="Secciones">
              <Link href="/comercios">Comercios</Link>
              <Link href="/repartidores">Repartidores</Link>
            </nav>
          </div>
        </header>
        <div className="awning" aria-hidden />
        <main id="contenido">{children}</main>
        <footer className="footer">
          <div className="wrap footer-row">
            <p>Voyya, Tostado, Santa Fe.</p>
            <ul>
              <li>
                <Link href="/comercios">Tengo un comercio</Link>
              </li>
              <li>
                <Link href="/repartidores">Quiero repartir</Link>
              </li>
              <li>
                <a href={PRIVACY_URL}>Política de privacidad</a>
              </li>
            </ul>
          </div>
        </footer>
      </body>
    </html>
  );
}
