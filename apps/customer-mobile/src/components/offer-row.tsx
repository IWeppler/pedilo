import { formatARSWhole, PROMO_IMAGE } from "@pedilo/domain";
import { useRef } from "react";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { trackOffer } from "@/lib/api";
import { rememberSource } from "@/lib/attribution";
import { offerScope, offerTitleAddsInfo } from "@/lib/offers";
import { font, radius, space, useTheme } from "@/lib/theme";

export interface RowOffer {
  merchant: { slug: string; name: string; logoUrl: string | null };
  offer: { id: string; title: string; label: string; minSubtotalMinor: number; productNames: string[] | null; imageUrl?: string | null };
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
            imageUrl={o.offer.imageUrl ?? null}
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
  imageUrl,
  onPress,
}: {
  width: number;
  title: string;
  label: string;
  merchantName: string;
  minSubtotalMinor: number;
  productNames: string[] | null;
  logoUrl: string | null;
  /** Imagen propia aprobada (ADR 0103): se ve entera y el descuento va solo en la franja de abajo. */
  imageUrl: string | null;
  onPress: () => void;
}) {
  const t = useTheme();
  if (imageUrl) return <OwnImageCard width={width} imageUrl={imageUrl} title={title} label={label} merchantName={merchantName} minSubtotalMinor={minSubtotalMinor} productNames={productNames} onPress={onPress} />;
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

/**
 * La oferta con la imagen que diseñó el comercio. La imagen es suya entera salvo la franja de abajo
 * (`PROMO_IMAGE.textZone`), donde la app pone el descuento real y el nombre del comercio sobre un
 * degradé: el dato que tiene que ser verdad lo escribe Voyya, nunca la imagen.
 */
function OwnImageCard({
  width,
  imageUrl,
  title,
  label,
  merchantName,
  minSubtotalMinor,
  productNames,
  onPress,
}: {
  width: number;
  imageUrl: string;
  title: string;
  label: string;
  merchantName: string;
  minSubtotalMinor: number;
  productNames: string[] | null;
  onPress: () => void;
}) {
  const t = useTheme();
  const showTitle = offerTitleAddsInfo(title, label);
  const scope = [offerScope(productNames), minSubtotalMinor > 0 ? `desde ${formatARSWhole(minSubtotalMinor)}` : null].filter(Boolean).join(", ");
  const height = width / PROMO_IMAGE.aspect;
  const zone = height * PROMO_IMAGE.textZone;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} en ${merchantName}. ${showTitle ? `${title}. ` : ""}${scope}`}
      style={({ pressed }) => [styles.offer, styles.ownImage, { width, height, backgroundColor: t.surface, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
    >
      <Photo url={imageUrl} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={[styles.zone, { height: zone + 24 }]}>
        <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none">
          <Defs>
            <LinearGradient id="offerZone" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#000" stopOpacity="0" />
              <Stop offset="0.45" stopColor="#000" stopOpacity="0.55" />
              <Stop offset="1" stopColor="#000" stopOpacity="0.78" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#offerZone)" />
        </Svg>
        <View style={styles.zoneCopy}>
          <Text style={[styles.zoneLabel]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {label}
          </Text>
          <Text style={styles.zoneMeta} numberOfLines={1}>
            {merchantName}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ownImage: { minHeight: 0, justifyContent: "flex-end" },
  zone: { position: "absolute", left: 0, right: 0, bottom: 0, justifyContent: "flex-end" },
  zoneCopy: { paddingHorizontal: space.lg, paddingBottom: space.md, gap: 1 },
  zoneLabel: { fontFamily: font.display, fontSize: 24, lineHeight: 27, fontWeight: "800", letterSpacing: -0.5, color: "#fff" },
  zoneMeta: { fontSize: 13, fontWeight: "600", color: "rgba(255,255,255,0.9)" },
  row: { gap: space.md, paddingHorizontal: space.lg, paddingVertical: 4, marginTop: space.lg },
  offer: { minHeight: 160, borderRadius: radius.lg, overflow: "hidden", justifyContent: "center" },
  offerCopy: { paddingHorizontal: space.xl, paddingVertical: space.lg, gap: 4 },
  offerShade: { backgroundColor: "rgba(0,0,0,0.5)" },
  offerLabel: { fontFamily: font.display, fontSize: 28, lineHeight: 30, fontWeight: "800", letterSpacing: -0.6 },
  offerTitle: { fontSize: 15, fontWeight: "700", marginTop: 2 },
  offerScope: { fontSize: 14, lineHeight: 19, fontWeight: "600" },
  offerMeta: { fontSize: 13, opacity: 0.85, marginTop: space.xs },
});
