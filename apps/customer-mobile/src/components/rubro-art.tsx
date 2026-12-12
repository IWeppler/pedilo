import { Image } from "expo-image";

import { categoryIcon, Icon, rubroIllustration } from "@/components/icon";
import { useTheme } from "@/lib/theme";

/**
 * Lo que se ve cuando un comercio no tiene logo o portada: la ilustración de su tipo de local
 * (hoja 02, ADR 0073) o, si es un rubro nuevo sin ilustración, el ícono.
 */
export function RubroArt({ slug, size, dim = false, color }: { slug: string | undefined; size: number; dim?: boolean; color?: string }) {
  const t = useTheme();
  const art = rubroIllustration(slug);
  if (art) return <Image source={art} style={{ width: size, height: size, opacity: dim ? 0.5 : 1 }} contentFit="contain" aria-hidden />;
  return <Icon name={categoryIcon(slug)} size={Math.round(size * 0.6)} color={color ?? (dim ? t.muted : t.text)} />;
}
