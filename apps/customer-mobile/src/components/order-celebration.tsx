import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { Icon } from "@/components/icon";
import { Text } from "@/components/text";
import { playOrderConfirmed } from "@/lib/sounds";
import { font, space } from "@/lib/theme";

/** Verde de la celebración: cálido y con buen contraste con el blanco (AA para texto grande). */
const GREEN = "#0E8A62";
const SHOW_MS = 2_300;

type Piece =
  | { kind: "dot"; angle: number; distance: number; size: number; color: string }
  | { kind: "squiggle"; angle: number; distance: number; color: string; rotate: number; path: string };

// Confeti fijo (no aleatorio): siempre se ve igual de prolijo.
const PIECES: Piece[] = [
  { kind: "dot", angle: -120, distance: 92, size: 12, color: "#F6E27F" },
  { kind: "dot", angle: -62, distance: 100, size: 12, color: "#F6E27F" },
  { kind: "dot", angle: -88, distance: 150, size: 5, color: "#A6E87F" },
  { kind: "dot", angle: 172, distance: 82, size: 12, color: "#A6E87F" },
  { kind: "dot", angle: 8, distance: 92, size: 12, color: "#A6E87F" },
  { kind: "dot", angle: 92, distance: 72, size: 12, color: "#8FE3B0" },
  { kind: "dot", angle: -28, distance: 168, size: 5, color: "#F6E27F" },
  { kind: "dot", angle: 70, distance: 140, size: 4, color: "#8FE3B0" },
  { kind: "dot", angle: 150, distance: 158, size: 5, color: "#F6E27F" },
  { kind: "squiggle", angle: 180, distance: 140, color: "#7FD3F7", rotate: -10, path: "M4 26 C 10 4, 26 4, 22 18 C 18 30, 6 22, 16 8 C 22 0, 30 6, 28 30" },
  { kind: "squiggle", angle: -42, distance: 150, color: "#B9A6F2", rotate: -24, path: "M2 22 C 10 10, 18 26, 26 12 C 30 6, 34 4, 38 4" },
  { kind: "squiggle", angle: 30, distance: 150, color: "#B9A6F2", rotate: 30, path: "M2 6 C 12 6, 20 12, 30 18 C 34 20, 37 22, 38 24" },
  { kind: "squiggle", angle: -150, distance: 150, color: "#8FE3B0", rotate: 12, path: "M2 18 C 8 4, 16 4, 20 14 C 24 24, 32 24, 38 10" },
];

/** Borde de «sello»: un círculo con 12 ondas suaves. */
const BADGE_PATH = (() => {
  const c = 48;
  const points = Array.from({ length: 121 }, (_, i) => {
    const a = (i / 120) * Math.PI * 2;
    const r = 42 + 3.5 * Math.cos(12 * a);
    return `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`;
  });
  return `M${points.join(" L")} Z`;
})();

/**
 * Pantalla de «¡Pedido confirmado!» al terminar la compra: sello que aparece con un rebote corto,
 * confeti que sale del centro, dos notas y vibración (si los sonidos están prendidos). Dura un
 * par de segundos; un toque la cierra antes. Con «reducir movimiento» solo aparece y se va.
 * `instant`: el fondo está entero desde el primer cuadro (recién pedido: no hay nada que mostrar
 * debajo). No se cierra hasta que `ready`, así nunca deja ver el seguimiento a medio cargar.
 */
export function OrderCelebration({
  merchantName,
  instant,
  ready,
  onDone,
}: {
  merchantName: string | undefined;
  instant: boolean;
  ready: boolean;
  onDone: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const [wantsClose, setWantsClose] = useState(false);
  const [backdrop] = useState(() => new Animated.Value(instant ? 1 : 0));
  const [badge] = useState(() => new Animated.Value(0));
  const [burst] = useState(() => new Animated.Value(0));
  const [title] = useState(() => new Animated.Value(0));
  const close = () => setWantsClose(true);

  const leaving = wantsClose && ready;
  useEffect(() => {
    if (!leaving) return;
    Animated.timing(backdrop, { toValue: 0, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(() => onDone());
    // onDone solo apaga la celebración.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving, backdrop]);

  useEffect(() => {
    playOrderConfirmed();
    AccessibilityInfo.announceForAccessibility(`Pedido confirmado. ${merchantName ?? "El comercio"} ya lo recibió.`);
    const ease = Easing.bezier(0.23, 1, 0.32, 1);
    if (reduceMotion) {
      badge.setValue(1);
      burst.setValue(1);
      title.setValue(1);
      Animated.timing(backdrop, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    } else {
      Animated.parallel([
        Animated.timing(backdrop, { toValue: 1, duration: 200, easing: ease, useNativeDriver: true }),
        Animated.sequence([
          // Recién pedido, se espera a que la pantalla termine de aparecer.
          Animated.delay(instant ? 260 : 80),
          Animated.spring(badge, { toValue: 1, damping: 11, stiffness: 180, mass: 0.8, useNativeDriver: true }),
        ]),
        Animated.sequence([Animated.delay(instant ? 320 : 140), Animated.timing(burst, { toValue: 1, duration: 650, easing: ease, useNativeDriver: true })]),
        Animated.sequence([Animated.delay(instant ? 400 : 220), Animated.timing(title, { toValue: 1, duration: 320, easing: ease, useNativeDriver: true })]),
      ]).start();
    }
    const timer = setTimeout(close, SHOW_MS + (instant ? 300 : 0));
    return () => clearTimeout(timer);
    // Se corre una sola vez, al aparecer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, { opacity: backdrop }]} pointerEvents={leaving ? "none" : "auto"}>
      {!leaving && <StatusBar style="light" />}
      <Pressable
        style={styles.fill}
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Pedido confirmado. Tocá para ver el seguimiento."
      >
        <View style={styles.center}>
          {PIECES.map((p, i) => {
            const rad = (p.angle * Math.PI) / 180;
            const translateX = burst.interpolate({ inputRange: [0, 1], outputRange: [0, Math.cos(rad) * p.distance] });
            const translateY = burst.interpolate({ inputRange: [0, 1], outputRange: [0, Math.sin(rad) * p.distance] });
            const scale = burst.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] });
            const opacity = burst.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 1, 1] });
            const rotate = p.kind === "squiggle" ? `${p.rotate}deg` : "0deg";
            return (
              <Animated.View
                key={i}
                pointerEvents="none"
                style={[styles.piece, { opacity, transform: [{ translateX }, { translateY }, { scale }, { rotate }] }]}
              >
                {p.kind === "dot" ? (
                  <View style={{ width: p.size, height: p.size, borderRadius: p.size / 2, backgroundColor: p.color }} />
                ) : (
                  <Svg width={40} height={32} viewBox="0 0 40 32">
                    <Path d={p.path} stroke={p.color} strokeWidth={4} strokeLinecap="round" fill="none" />
                  </Svg>
                )}
              </Animated.View>
            );
          })}

          <Animated.View
            style={{
              opacity: badge.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
              transform: [{ scale: badge.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
            }}
          >
            <Svg width={96} height={96} viewBox="0 0 96 96">
              <Path d={BADGE_PATH} fill="#ffffff" />
            </Svg>
            <View style={[StyleSheet.absoluteFill, styles.center]}>
              <Icon name="check" size={40} color={GREEN} />
            </View>
          </Animated.View>
        </View>

        <Animated.View
          style={[
            styles.copy,
            { opacity: title, transform: [{ translateY: title.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] },
          ]}
        >
          <Text style={styles.title}>¡Pedido confirmado!</Text>
          <Text style={styles.subtitle}>{merchantName ?? "El comercio"} ya lo recibió. Te avisamos cada paso.</Text>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: GREEN, zIndex: 100 },
  fill: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.xl, paddingHorizontal: space.xl },
  center: { alignItems: "center", justifyContent: "center" },
  piece: { position: "absolute" },
  copy: { alignItems: "center", gap: space.sm, marginTop: space.lg },
  title: { color: "#ffffff", fontSize: 28, fontWeight: "800", fontFamily: font.display, textAlign: "center" },
  subtitle: { color: "rgba(255,255,255,0.88)", fontSize: 16, textAlign: "center" },
});
