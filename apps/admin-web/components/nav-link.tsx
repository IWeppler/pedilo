"use client";

import { Activity, BadgePercent, Ban, Bike, ChartColumn, Flag, Megaphone, MessageSquare, MessageSquareWarning, Receipt, Settings, Store, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { isInSection, SETTINGS_SECTIONS } from "@/lib/sections";
import { cn } from "@/lib/utils";

const NAV_GROUPS: { label: string | null; items: { href: string; label: string; icon: LucideIcon; sections?: string[] }[] }[] = [
  {
    label: "Decidir",
    items: [
      { href: "/stages", label: "Etapas", icon: Flag },
      { href: "/metrics", label: "Métricas", icon: ChartColumn },
    ],
  },
  {
    label: "Operación",
    items: [
      { href: "/live", label: "En vivo", icon: Activity },
      { href: "/orders", label: "Pedidos", icon: Receipt },
      { href: "/claims", label: "Reclamos", icon: MessageSquareWarning },
      { href: "/cancellations", label: "Cancelaciones", icon: Ban },
      { href: "/rating-comments", label: "Comentarios", icon: MessageSquare },
    ],
  },
  {
    label: "Marketing",
    items: [
      { href: "/campaigns", label: "Campañas", icon: Megaphone },
      { href: "/promotions", label: "Promos de Voyya", icon: BadgePercent },
    ],
  },
  {
    label: "Contactos",
    items: [
      { href: "/merchants", label: "Comercios", icon: Store },
      { href: "/couriers", label: "Repartidores", icon: Bike },
      { href: "/customers", label: "Clientes", icon: Users },
    ],
  },
  {
    label: null,
    // Abre la primera sección; queda marcado en todas.
    items: [{ href: SETTINGS_SECTIONS[0].href, label: "Configuración", icon: Settings, sections: SETTINGS_SECTIONS.map((s) => s.href) }],
  },
];

/** Todas las secciones, para «Ir a» en la búsqueda (Ctrl+K). */
export const PANEL_SECTIONS: { href: string; label: string; group: string }[] = [
  ...NAV_GROUPS.flatMap((g) => g.items.filter((i) => !i.sections).map((i) => ({ href: i.href, label: i.label, group: g.label ?? "" }))),
  ...SETTINGS_SECTIONS.map((s) => ({ href: s.href, label: s.label, group: "Configuración" })),
];

const linkClass =
  "flex items-center gap-3 rounded-md px-3 py-1.5 text-sm max-md:py-2.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:group-data-[collapsed=true]/sidebar:justify-center md:group-data-[collapsed=true]/sidebar:px-0";
const idleClass = "text-muted-foreground hover:bg-muted hover:text-foreground";

/**
 * Navegación del sidebar con el ítem activo marcado. Con el sidebar colapsado se ven solo los
 * íconos (el nombre queda para lectores de pantalla y como tooltip). Lee la URL (`usePathname`),
 * así que con Cache Components va dentro de un <Suspense> con `MainNavFallback`.
 */
export function MainNav() {
  const pathname = usePathname();
  return <NavList isActive={(href) => isInSection(pathname, href)} />;
}

/** Misma navegación sin estado activo, para el shell estático. */
export function MainNavFallback() {
  return <NavList isActive={() => false} />;
}

function NavList({ isActive }: { isActive: (href: string) => boolean }) {
  return (
    <nav aria-label="Secciones" className="grid gap-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.label ?? "more"} role="group" aria-label={group.label ?? "Más"} className="grid gap-0.5">
          {group.label && (
            <p aria-hidden className="px-3 pb-1 text-xs text-muted-foreground md:group-data-[collapsed=true]/sidebar:hidden">
              {group.label}
            </p>
          )}
          {group.items.map(({ href, label, icon: Icon, sections = [href] }) => {
            const active = sections.some(isActive);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                title={label}
                className={cn(linkClass, active ? "bg-foreground font-medium text-background" : idleClass)}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="md:group-data-[collapsed=true]/sidebar:sr-only">{label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
