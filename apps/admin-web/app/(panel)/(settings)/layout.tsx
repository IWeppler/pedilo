import { type ReactNode, Suspense } from "react";

import { SettingsNav, SettingsNavFallback } from "@/components/settings-nav";

/** Configuración: un submenú al costado (arriba en pantallas chicas) y la sección elegida. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div data-wide className="grid min-w-0 gap-6 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
      <Suspense fallback={<SettingsNavFallback />}>
        <SettingsNav />
      </Suspense>
      <div className="grid min-w-0 max-w-5xl content-start gap-6">{children}</div>
    </div>
  );
}
