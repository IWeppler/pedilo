import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Line } from "react-native-svg";

import { Text } from "@/components/text";
import { font, radius, space, useTheme } from "@/lib/theme";

const STUB = 104;
const NOTCH = 14;

/**
 * Oferta con forma de cupón (ADR 0073): el descuento en el talón coral, una sola vez; del otro lado
 * del troquel, a qué aplica y dónde. Las muescas toman el color del fondo de la pantalla.
 */
export function Coupon({ label, children, minHeight = 76 }: { label: string; children: ReactNode; minHeight?: number }) {
  const t = useTheme();
  return (
    <View style={[styles.coupon, { minHeight }]}>
      <View style={[styles.stub, { backgroundColor: t.accent }]}>
        <Text style={[styles.label, { color: t.accentText }]} numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.8}>
          {label}
        </Text>
      </View>
      <View style={[styles.copy, { backgroundColor: t.accentSoft }]}>{children}</View>
      {/* Troquel: línea punteada (en iOS un borde punteado de un solo lado no se dibuja) y dos muescas. */}
      <View pointerEvents="none" style={styles.perforation}>
        <Svg width={2} height="100%">
          <Line x1={1} y1={0} x2={1} y2="100%" stroke={t.accent} strokeWidth={1.5} strokeDasharray="4 4" strokeOpacity={0.4} />
        </Svg>
      </View>
      <View pointerEvents="none" style={[styles.notch, { top: -NOTCH / 2, backgroundColor: t.background }]} />
      <View pointerEvents="none" style={[styles.notch, { bottom: -NOTCH / 2, backgroundColor: t.background }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  coupon: { flexDirection: "row", borderRadius: radius.md, overflow: "hidden" },
  stub: { width: STUB, justifyContent: "center", paddingHorizontal: space.md, paddingVertical: space.md },
  label: { fontFamily: font.display, fontSize: 22, lineHeight: 24, fontWeight: "800", letterSpacing: -0.4 },
  copy: { flex: 1, gap: 2, justifyContent: "center", paddingVertical: space.md, paddingLeft: space.lg, paddingRight: space.md },
  perforation: { position: "absolute", left: STUB - 1, top: 10, bottom: 10, width: 2 },
  notch: { position: "absolute", left: STUB - NOTCH / 2, width: NOTCH, height: NOTCH, borderRadius: NOTCH / 2 },
});
