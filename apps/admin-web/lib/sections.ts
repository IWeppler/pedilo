/** Las secciones de Configuración, en el orden del submenú. La primera es la que abre el botón del menú. */
export const SETTINGS_SECTIONS = [
  { href: "/cities", label: "Ciudades" },
  { href: "/categories", label: "Categorías" },
  { href: "/fees", label: "Tarifas" },
  { href: "/ads", label: "Publicidad" },
] as const;

/** `pathname` es esa sección o una página de adentro. */
export const isInSection = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
