import Link from "next/link";
import type { ReactNode } from "react";

import { Logo } from "@/components/logo";
import { SiteNav } from "@/components/site-nav";
import { PRIVACY_URL } from "@/lib/config";

export default function WebLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="wrap header">
        <Logo />
        <SiteNav />
      </header>
      <main id="contenido">{children}</main>
      <footer className="wrap footer">
        <p>Voyya, Tostado, Santa Fe</p>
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
      </footer>
    </>
  );
}
