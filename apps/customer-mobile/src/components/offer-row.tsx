import { formatARSWhole } from "@pedilo/domain";
import { useRef } from "react";
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { trackOffer } from "@/lib/api";
import { rememberSource } from "@/lib/attribution";
import { font, radius, space, useTheme } from "@/lib/theme";

export interface RowOffer {
  merchant: { slug: string; name: string; logoUrl: string | null };
  offer: { id: string; title: string; label: string; minSubtotalMinor: number };
}

const CARD_WIDTH = 300;

/** Impresiones ya contadas en esta sesión de la app: una por oferta. */
const seen = new Set<string>();
function markSeen(id: string) {
  if (seen.has(id)) return;
  seen.add(id);
  trackOffer(id, "impression");
}

/**
 * Ofertas de los comercios en el inicio (ADR 0030). Cuenta una impresión cuando una tarjeta entra
 * entera o casi en pantalla (al cargar y cada vez que el scroll se detiene) y un clic al tocarla;
 * el toque queda como origen del próximo pedido en ese comercio (ADR 0050).
 */
export function OfferRow({ offers, onOpen }: { offers: RowOffer[]; onOpen: (slug: string) => void }) {
  const { width } = useWindowDimensions();
  // Posición de cada tarjeta dentro de la fila, para saber cuáles se ven.
  const positions = useRef(new Map<string, number>()).current;
  const visibleFrom = (scrollX: number) => {
    for (const [id, x] of positions) if (x + CARD_WIDTH / 2 >= scrollX && x + CARD_WIDTH / 2 <= scrollX + width) markSeen(id);
  };

  const onLayout = (id: string) => (e: LayoutChangeEvent) => {
    positions.set(id, e.nativeEvent.layout.x);
    // Antes de cualquier scroll: se ven las que entran en el ancho de la pantalla.
    if (e.nativeEvent.layout.x + CARD_WIDTH / 2 <= width) markSeen(id);
  };
  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => visibleFrom(e.nativeEvent.contentOffset.x);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      decelerationRate="fast"
      onMomentumScrollEnd={onScrollEnd}
      onScrollEndDrag={onScrollEnd}
    >
      {offers.map((o) => (
        <View key={o.offer.id} onLayout={onLayout(o.offer.id)}>
          <OfferCard
            title={o.offer.title}
            label={o.offer.label}
            merchantName={o.merchant.name}
            minSubtotalMinor={o.offer.minSubtotalMinor}
            logoUrl={o.merchant.logoUrl}
            onPress={() => {
              trackOffer(o.offer.id, "click");
              rememberSource("OFFER", o.offer.id, o.merchant.slug);
              onOpen(o.merchant.slug);
            }}
          />
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * Oferta de un comercio en el banner del inicio: el descuento grande en tomate, qué es y dónde. Es
 * la única pieza de color fuerte de la pantalla.
 */
function OfferCard({
  title,
  label,
  merchantName,
  minSubtotalMinor,
  logoUrl,
  onPress,
}: {
  title: string;
  label: string;
  merchantName: string;
  minSubtotalMinor: number;
  logoUrl: string | null;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} en ${merchantName}: ${title}`}
      style={({ pressed }) => [styles.offer, { backgroundColor: t.accent, opacity: pressed ? 0.88 : 1 }]}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={[styles.offerLabel, { color: t.accentText }]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={[styles.offerTitle, { color: t.accentText }]} numberOfLines={2}>
          {title}
        </Text>
        <Text style={[styles.offerMeta, { color: t.accentText }]} numberOfLines={1}>
          {merchantName}
          {minSubtotalMinor > 0 ? ` · desde ${formatARSWhole(minSubtotalMinor)}` : ""}
        </Text>
      </View>
      {logoUrl && (
        <View style={styles.offerLogo}>
          <Photo url={logoUrl} style={StyleSheet.absoluteFill} />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md, paddingHorizontal: space.lg, paddingVertical: 4, marginTop: space.lg },
  offer: { width: CARD_WIDTH, minHeight: 116, borderRadius: radius.lg, padding: space.lg, flexDirection: "row", alignItems: "center", gap: space.md },
  offerLabel: { fontFamily: font.display, fontSize: 28, lineHeight: 30, fontWeight: "800", letterSpacing: -0.6 },
  offerTitle: { fontSize: 15, fontWeight: "700" },
  offerMeta: { fontSize: 13, opacity: 0.85 },
  offerLogo: { width: 56, height: 56, borderRadius: radius.md, overflow: "hidden", backgroundColor: "#ffffff" },
});
