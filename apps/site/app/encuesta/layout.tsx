import type { ReactNode } from "react";

import { Logo } from "@/components/logo";

/** Una sola pantalla, sin menú ni pie: quien llega por un link viene solo a contestar. */
export default function SurveyLayout({ children }: { children: ReactNode }) {
  return (
    <div className="survey">
      <header className="header">
        <Logo />
      </header>
      <main id="contenido">{children}</main>
    </div>
  );
}
