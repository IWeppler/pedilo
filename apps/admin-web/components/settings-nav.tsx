"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { isInSection, SETTINGS_SECTIONS } from "@/lib/sections";
import { cn } from "@/lib/utils";

/** Submenú de Configuración. Lee la URL, así que va dentro de un <Suspense> con `SettingsNavFallback`. */
export function SettingsNav() {
  return <SectionLinks pathname={usePathname()} />;
}

/** El mismo submenú sin la sección marcada, para el shell estático. */
export function SettingsNavFallback() {
  return <SectionLinks pathname="" />;
}

function SectionLinks({ pathname }: { pathname: string }) {
  return (
    <nav aria-label="Configuración" className="flex gap-0.5 overflow-x-auto max-lg:border-b max-lg:pb-3 lg:sticky lg:top-20 lg:flex-col lg:self-start">
      {SETTINGS_SECTIONS.map(({ href, label }) => {
        const active = isInSection(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:flex-1 max-sm:px-1.5 max-sm:py-3 max-sm:text-center",
              active ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
