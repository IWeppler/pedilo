import Image from "next/image";
import type { ReactNode } from "react";

import { Logo } from "@/components/logo";
import illustration from "@/images/mostrador.webp";

/** Una sola pantalla, sin menú ni pie: quien llega por un link viene solo a contestar. */
export default function SurveyLayout({ children }: { children: ReactNode }) {
  return (
    <div className="survey">
      <header className="survey-side">
        {/* Decorativa. En el celular no se muestra ni se baja. */}
        <Image src={illustration} alt="" sizes="420px" loading="lazy" />
        <Logo />
      </header>
      <main id="contenido">{children}</main>
    </div>
  );
}
