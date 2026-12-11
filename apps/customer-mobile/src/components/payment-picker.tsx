import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { Icon, type IconName } from "@/components/icon";
import { Text } from "@/components/text";
import { font, radius, space, useTheme } from "@/lib/theme";

export type PayMethod = "MERCADO_PAGO" | "CASH" | "TRANSFER";

export interface PayOption {
  method: PayMethod;
  icon: IconName;
  label: string;
  detail: string;
}

/**
 * «¿Cómo querés pagar?» (ADR 0071): tarjetas grandes que se deslizan, con la elegida en el color
 * fuerte. Va primero la tarjeta (o la cuenta de Mercado Pago) y después lo que acepte el comercio.
 * Con una sola opción, la tarjeta ocupa todo el ancho y no se desliza.
 */
export function PaymentPicker({
  options,
  value,
  onChange,
  bleed,
}: {
  options: PayOption[];
  value: PayMethod;
  onChange: (method: PayMethod) => void;
  /** Margen horizontal de la pantalla: las tarjetas llegan hasta el borde al deslizar. */
  bleed: number;
}) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const single = options.length === 1;
  // Se ve el comienzo de la siguiente: así se entiende que se desliza.
  const cardWidth = single ? width - bleed * 2 : Math.min(300, (width - bleed * 2) * 0.78);

  return (
    <ScrollView
      horizontal
      scrollEnabled={!single}
      showsHorizontalScrollIndicator={false}
      snapToInterval={cardWidth + space.md}
      decelerationRate="fast"
      style={{ marginHorizontal: -bleed, flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: bleed, gap: space.md }}
      accessibilityRole="radiogroup"
      accessibilityLabel="Cómo querés pagar"
    >
      {options.map((o) => {
        const selected = o.method === value;
        const ink = selected ? t.primaryText : t.text;
        return (
          <Pressable
            key={o.method}
            onPress={() => onChange(o.method)}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${o.label}. ${o.detail}`}
            style={({ pressed }) => [
              styles.card,
              {
                width: cardWidth,
                backgroundColor: selected ? t.primary : t.surface,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              },
            ]}
          >
            <View style={[styles.iconWrap, { backgroundColor: selected ? "rgba(255,255,255,0.14)" : t.background }]}>
              <Icon name={o.icon} size={22} color={ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: ink }]} numberOfLines={1}>
                {o.label}
              </Text>
              <Text style={[styles.detail, { color: selected ? t.primaryText : t.muted, opacity: selected ? 0.8 : 1 }]} numberOfLines={2}>
                {o.detail}
              </Text>
            </View>
            <View style={[styles.radio, { borderColor: selected ? t.primaryText : t.border }]}>
              {selected && <View style={[styles.radioDot, { backgroundColor: t.primaryText }]} />}
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 92,
    borderRadius: radius.lg,
    padding: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
  },
  iconWrap: { width: 44, height: 44, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  label: { fontFamily: font.display, fontSize: 17, fontWeight: "700" },
  detail: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
});
