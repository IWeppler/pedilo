import { formatARSWhole } from "@pedilo/domain";
import { useRef } from "react";
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { trackOffer } from "@/lib/api";
import { rememberSource } from "@/lib/attribution";
import { offerScope, offerTitleAddsInfo } from "@/lib/offers";
import { font, radius, space, useTheme } from "@/lib/theme";

export interface RowOffer {
  merchant: { slug: string; name: string; logoUrl: string | null };
  offer: { id: string; title: string; label: string; minSubtotalMinor: number; productNames: string[] | null };
}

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
  const cardWidth = Math.min(Math.max(width - space.lg * 3, 240), 380);
  // Posición de cada tarjeta dentro de la fila, para saber cuáles se ven.
  const positions = useRef(new Map<string, number>()).current;
  const visibleFrom = (scrollX: number) => {
    for (const [id, x] of positions) if (x + cardWidth / 2 >= scrollX && x + cardWidth / 2 <= scrollX + width) markSeen(id);
  };

  const onLayout = (id: string) => (e: LayoutChangeEvent) => {
    positions.set(id, e.nativeEvent.layout.x);
    // Antes de cualquier scroll: se ven las que entran en el ancho de la pantalla.
    if (e.nativeEvent.layout.x + cardWidth / 2 <= width) markSeen(id);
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
            width={cardWidth}
            title={o.offer.title}
            label={o.offer.label}
            merchantName={o.merchant.name}
            minSubtotalMinor={o.offer.minSubtotalMinor}
            productNames={o.offer.productNames}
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
 * Oferta de un comercio en el banner del inicio: el descuento grande una sola vez, a qué aplica y
 * dónde (ADR 0073). El título del comercio va solo si agrega algo. Con foto, la
 * foto cubre la tarjeta entera con un oscurecido parejo para que el texto blanco se lea; sin foto,
 * fondo coral. Al tocarla se achica apenas (no se transparenta: dejaría ver el fondo).
 */
function OfferCard({
  width,
  title,
  label,
  merchantName,
  minSubtotalMinor,
  productNames,
  logoUrl,
  onPress,
}: {
  width: number;
  title: string;
  label: string;
  merchantName: string;
  minSubtotalMinor: number;
  productNames: string[] | null;
  logoUrl: string | null;
  onPress: () => void;
}) {
  const t = useTheme();
  const textColor = logoUrl ? "#fff" : t.accentText;
  const showTitle = offerTitleAddsInfo(title, label);
  const scope = [offerScope(productNames), minSubtotalMinor > 0 ? `desde ${formatARSWhole(minSubtotalMinor)}` : null].filter(Boolean).join(", ");
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} en ${merchantName}. ${showTitle ? `${title}. ` : ""}${scope}`}
      style={({ pressed }) => [styles.offer, { width, backgroundColor: t.accent, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
    >
      {logoUrl && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Photo small url={logoUrl} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, styles.offerShade]} />
        </View>
      )}
      <View style={styles.offerCopy}>
        <Text style={[styles.offerLabel, { color: textColor }]} numberOfLines={2}>
          {label}
        </Text>
        {showTitle && (
          <Text style={[styles.offerTitle, { color: textColor }]} numberOfLines={1}>
            {title}
          </Text>
        )}
        <Text style={[styles.offerScope, { color: textColor }]} numberOfLines={2}>
          {scope}
        </Text>
        <Text style={[styles.offerMeta, { color: textColor }]} numberOfLines={1}>
          {merchantName}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md, paddingHorizontal: space.lg, paddingVertical: 4, marginTop: space.lg },
  offer: { minHeight: 160, borderRadius: radius.lg, overflow: "hidden", justifyContent: "center" },
  offerCopy: { paddingHorizontal: space.xl, paddingVertical: space.lg, gap: 4 },
  offerShade: { backgroundColor: "rgba(0,0,0,0.5)" },
  offerLabel: { fontFamily: font.display, fontSize: 28, lineHeight: 30, fontWeight: "800", letterSpacing: -0.6 },
  offerTitle: { fontSize: 15, fontWeight: "700", marginTop: 2 },
  offerScope: { fontSize: 14, lineHeight: 19, fontWeight: "600" },
  offerMeta: { fontSize: 13, opacity: 0.85, marginTop: space.xs },
});
