import { useEffect } from "react";
import { type DimensionValue, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { radius, space, useTheme } from "@/lib/theme";

/**
 * Bloques grises con la forma de la pantalla que está por aparecer, en vez de un loader que gira:
 * el cliente ve dónde va a estar cada cosa. Laten suave; sin animación si el teléfono pide menos movimiento.
 */
export function Bone({ width = "100%", height, round, style }: { width?: DimensionValue; height: number; round?: boolean; style?: ViewStyle }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!reduced) opacity.value = withRepeat(withTiming(0.45, { duration: 750 }), -1, true);
  }, [opacity, reduced]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[{ width, height, backgroundColor: t.surface, borderRadius: round ? radius.pill : radius.sm }, pulse, style]}
    />
  );
}

/** Esqueleto de la pantalla de un comercio: portada, logo, nombre, datos, secciones y productos. */
export function MerchantSkeleton({ coverColor, topInset }: { coverColor: string; topInset: number }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.background }} accessibilityLabel="Cargando el comercio" accessible>
      <View style={{ height: 190, paddingTop: topInset, backgroundColor: coverColor }} />
      <View style={styles.info}>
        <View style={[styles.logo, { backgroundColor: t.background }]}>
          <Bone width={66} height={66} />
        </View>
        <Bone width="70%" height={30} />
        <Bone width="45%" height={14} />
        <Bone width="60%" height={14} />
        <View style={[styles.facts, { borderTopColor: t.border }]}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={styles.fact}>
              <Bone width={32} height={32} round />
              <Bone width="70%" height={14} />
              <Bone width="45%" height={10} />
            </View>
          ))}
        </View>
      </View>
      <View style={styles.tabs}>
        {[80, 110, 90].map((w) => (
          <Bone key={w} width={w} height={34} round />
        ))}
      </View>
      {[0, 1, 2].map((i) => (
        <View key={i} style={[styles.product, { borderBottomColor: t.border }]}>
          <View style={{ flex: 1, gap: space.sm }}>
            <Bone width="65%" height={16} />
            <Bone width="90%" height={12} />
            <Bone width="30%" height={16} style={{ marginTop: space.sm }} />
          </View>
          <Bone width={104} height={104} />
        </View>
      ))}
    </View>
  );
}

/** Esqueleto de la lista de comercios del inicio. */
export function MerchantListSkeleton() {
  return (
    <View style={{ width: "100%", gap: space.lg }} accessibilityLabel="Cargando comercios" accessible>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={{ flexDirection: "row", gap: space.md, alignItems: "center" }}>
          <Bone width={72} height={72} style={{ borderRadius: radius.md }} />
          <View style={{ flex: 1, gap: space.sm }}>
            <Bone width="60%" height={16} />
            <Bone width="80%" height={12} />
            <Bone width="40%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  info: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.sm },
  logo: { width: 72, height: 72, borderRadius: radius.md, padding: 3, marginTop: -36 - space.lg, marginBottom: space.xs },
  facts: { flexDirection: "row", gap: space.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, marginTop: space.xs },
  fact: { flex: 1, alignItems: "center", gap: 4 },
  tabs: { flexDirection: "row", gap: space.sm, paddingHorizontal: space.lg, marginTop: space.xl },
  product: { flexDirection: "row", gap: space.md, marginHorizontal: space.lg, paddingVertical: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
});
