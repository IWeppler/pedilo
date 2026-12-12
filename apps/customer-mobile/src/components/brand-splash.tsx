import { Image } from "expo-image";
import { useEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";

import mark from "../../assets/brand/mark.json";

/** Mismo ancho que `imageWidth` del splash nativo en app.json: así el cambio no se nota. */
const SIZE = 180;
const DURATION = 750;
/** Hacia dónde apunta la flecha (de su centro a la punta). */
const { dx, dy } = mark.motion;

/**
 * Entrada de la app (ADR 0074). Arranca idéntica al splash nativo (la flecha sobre petróleo) y
 * cuenta el nombre: la flecha toma impulso hacia atrás y sale disparada hacia donde apunta
 * («voy ya») mientras la pantalla se desvanece sobre el catálogo. Con «reducir movimiento»,
 * solo un fundido.
 */
export function BrandSplash({ onDone }: { onDone: () => void }) {
  const reduce = useReducedMotion();
  const go = useSharedValue(0);
  const exit = useSharedValue(0);

  useEffect(() => {
    if (reduce) {
      exit.value = withTiming(1, { duration: 250 });
    } else {
      // Impulso (−) y salida (+), en unidades del ancho de la marca.
      go.value = withSequence(
        withTiming(-0.06, { duration: 180, easing: Easing.out(Easing.quad) }),
        withTiming(1, { duration: 480, easing: Easing.in(Easing.cubic) }),
      );
      exit.value = withDelay(330, withTiming(1, { duration: 380, easing: Easing.out(Easing.quad) }));
    }
    const timer = setTimeout(onDone, reduce ? 260 : DURATION);
    return () => clearTimeout(timer);
  }, [reduce, go, exit, onDone]);

  const screen = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));
  const arrow = useAnimatedStyle(() => ({
    transform: [
      { translateX: go.value * dx * SIZE * 1.4 },
      { translateY: go.value * dy * SIZE * 1.4 },
      { scale: go.value < 0 ? 1 + go.value : 1 - go.value * 0.25 },
    ],
  }));

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.screen, screen]} aria-hidden>
      <Animated.View style={[styles.mark, arrow]}>
        <Image source={require("../../assets/images/splash-icon.png")} style={StyleSheet.absoluteFill} contentFit="contain" />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: mark.colors.bg, alignItems: "center", justifyContent: "center", zIndex: 100 },
  mark: { width: SIZE, height: SIZE },
});
