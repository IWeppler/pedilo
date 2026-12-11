import { formatARSWhole } from "@pedilo/domain";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "@/components/text";
import { useCart } from "@/lib/cart";
import { font, radius, space, useTheme } from "@/lib/theme";

/**
 * Botón del pedido en curso, abajo de la pantalla. Sin caja alrededor: la píldora sola sobre el
 * fondo, un poco separada del borde (igual que «Confirmar pedido»). `onlyFor`: mostrarla solo si el
 * carrito es de ese comercio.
 */
export function CartBar({ onlyFor }: { onlyFor?: string }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { cart, itemCount, subtotalMinor } = useCart();
  if (!cart || (onlyFor && cart.merchantSlug !== onlyFor)) return null;

  return (
    <View style={[styles.wrap, { paddingBottom: insets.bottom + space.lg }]}>
      <Pressable
        onPress={() => router.push("/cart")}
        accessibilityRole="button"
        accessibilityLabel={`Ver pedido de ${cart.merchantName}: ${itemCount} productos, ${formatARSWhole(subtotalMinor)}`}
        style={({ pressed }) => [styles.bar, { backgroundColor: t.primary, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={[styles.count, { color: t.accentText, backgroundColor: t.accent }]}>{itemCount}</Text>
        <Text style={[styles.label, { color: t.primaryText, flex: 1 }]} numberOfLines={1}>
          Ver pedido{onlyFor ? "" : ` · ${cart.merchantName}`}
        </Text>
        <Text style={[styles.label, { color: t.primaryText }]}>{formatARSWhole(subtotalMinor)}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: space.lg, paddingTop: space.sm },
  bar: { flexDirection: "row", alignItems: "center", gap: space.md, borderRadius: radius.pill, height: 54, paddingHorizontal: space.lg },
  count: { borderRadius: 999, minWidth: 26, textAlign: "center", paddingHorizontal: 6, paddingVertical: 2, overflow: "hidden", fontWeight: "700" },
  label: { fontFamily: font.display, fontSize: 16, fontWeight: "700", flexShrink: 1 },
});
