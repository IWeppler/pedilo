import { useEffect } from "react";
import { type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { trackBanner } from "@/lib/api";
import { rememberSource } from "@/lib/attribution";
import { radius, space, useTheme } from "@/lib/theme";

export interface CarouselBanner {
  id: string;
  imageUrl: string;
  title: string;
  merchant: { slug: string; name: string };
}

/** Impresiones ya contadas en esta sesión de la app: una por banner. */
const seen = new Set<string>();
function markSeen(id: string | undefined) {
  if (!id || seen.has(id)) return;
  seen.add(id);
  trackBanner(id, "impression");
}

/**
 * Banners de los comercios (ADR 0048): 2:1, con la etiqueta «Publicidad» para que nunca se
 * confundan con contenido de Pedilo. Cuenta una impresión cuando el banner se ve y un clic al tocarlo;
 * el toque queda como origen del próximo pedido en ese comercio (ADR 0050).
 */
export function BannerCarousel({ banners, onOpen }: { banners: CarouselBanner[]; onOpen: (slug: string) => void }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(width - space.lg * 2, 560);
  const step = cardWidth + space.sm;
  // El primero se ve apenas carga; los demás, cuando el carrusel se detiene en ellos.
  useEffect(() => markSeen(banners[0]?.id), [banners]);
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => markSeen(banners[Math.round(e.nativeEvent.contentOffset.x / step)]?.id);

  if (banners.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={step}
      decelerationRate="fast"
      onMomentumScrollEnd={onScrollEnd}
      contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.sm, marginTop: space.lg }}
    >
      {banners.map((b) => (
        <Pressable
          key={b.id}
          accessibilityRole="button"
          accessibilityLabel={`Publicidad de ${b.merchant.name}: ${b.title}`}
          onPress={() => {
            trackBanner(b.id, "click");
            rememberSource("BANNER", b.id, b.merchant.slug);
            onOpen(b.merchant.slug);
          }}
          style={[styles.card, { width: cardWidth, backgroundColor: t.surface }]}
        >
          <Photo url={b.imageUrl} style={styles.image} />
          <View style={styles.tag}>
            <Text style={styles.tagText}>Publicidad</Text>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { aspectRatio: 2, borderRadius: radius.md, overflow: "hidden" },
  image: { width: "100%", height: "100%" },
  tag: { position: "absolute", top: space.sm, left: space.sm, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  tagText: { color: "#fff", fontSize: 11, fontWeight: "600" },
});
