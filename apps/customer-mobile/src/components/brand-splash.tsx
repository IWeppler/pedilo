import { Image } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";

import { useLaunchReady } from "@/lib/launch";

import mark from "../../assets/brand/mark.json";

/** Mismo ancho que `imageWidth` del splash nativo en app.json: así el cambio no se nota. */
const SIZE = 180;
/** Fundido del splash nativo sobre este, que es idéntico. */
const HANDOFF = 200;
/** Lo mínimo que se ve la marca quieta: sin esto la salida se siente un parpadeo. */
const MIN_HOLD = 500;
/** Con una conexión muy mala no se espera más que esto: la app sigue con su propia carga. */
const MAX_HOLD = 6_000;
/** Respiro para que el contenido recién llegado termine de dibujarse y no trabe la salida. */
const SETTLE = 150;
const PULL = 260;
const LAUNCH = 520;
const FADE = 360;
/** Hacia dónde apunta la flecha (de su centro a la punta). */
const { dx, dy } = mark.motion;

SplashScreen.setOptions({ duration: HANDOFF, fade: true });

/**
 * Entrada de la app (ADR 0074). Arranca idéntica al splash nativo (la flecha sobre petróleo),
 * espera a que la primera pantalla tenga contenido y recién ahí sale: la flecha toma impulso hacia
 * atrás y va disparada hacia donde apunta («voy ya») mientras la pantalla se desvanece. Si la espera
 * se alarga, la flecha se mueve apenas. Con «reducir movimiento», solo un fundido.
 */
export function BrandSplash({ onDone }: { onDone: () => void }) {
  const reduce = useReducedMotion();
  const launchReady = useLaunchReady();
  const [shown, setShown] = useState(false);
  const [held, setHeld] = useState(false);
  const [expired, setExpired] = useState(false);
  const go = useSharedValue(0);
  const exit = useSharedValue(0);

  // El splash nativo se va cuando la marca de acá ya está cargada, nunca antes.
  const show = useCallback(() => setShown(true), []);
  useEffect(() => {
    const timer = setTimeout(show, 1_000);
    return () => clearTimeout(timer);
  }, [show]);

  useEffect(() => {
    if (!shown) return;
    void SplashScreen.hideAsync();
    const hold = setTimeout(() => setHeld(true), HANDOFF + MIN_HOLD);
    const limit = setTimeout(() => setExpired(true), MAX_HOLD);
    return () => {
      clearTimeout(hold);
      clearTimeout(limit);
    };
  }, [shown]);

  const leaving = held && (launchReady || expired);

  useEffect(() => {
    if (!held) return;
    if (!leaving) {
      if (reduce) return;
      const ease = Easing.inOut(Easing.sin);
      go.value = withRepeat(withSequence(withTiming(-0.05, { duration: 700, easing: ease }), withTiming(0, { duration: 700, easing: ease })), -1);
      return;
    }
    if (reduce) {
      exit.value = withTiming(1, { duration: 250 });
    } else {
      go.value = withDelay(
        SETTLE,
        withSequence(
          withTiming(-0.08, { duration: PULL, easing: Easing.out(Easing.quad) }),
          withTiming(1, { duration: LAUNCH, easing: Easing.in(Easing.cubic) }),
        ),
      );
      exit.value = withDelay(SETTLE + PULL + LAUNCH - FADE, withTiming(1, { duration: FADE, easing: Easing.in(Easing.quad) }));
    }
    const timer = setTimeout(onDone, reduce ? 280 : SETTLE + PULL + LAUNCH + 40);
    return () => clearTimeout(timer);
  }, [held, leaving, reduce, go, exit, onDone]);

  const screen = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));
  const arrow = useAnimatedStyle(() => ({
    transform: [
      { translateX: go.value * dx * SIZE * 2.2 },
      { translateY: go.value * dy * SIZE * 2.2 },
      { scale: go.value < 0 ? 1 + go.value : 1 - go.value * 0.25 },
    ],
  }));

  return (
    <Animated.View pointerEvents={leaving ? "none" : "auto"} style={[StyleSheet.absoluteFill, styles.screen, screen]} aria-hidden>
      {!leaving && <StatusBar style="light" />}
      <Animated.View style={[styles.mark, arrow]}>
        <Image source={require("../../assets/images/splash-icon.png")} style={StyleSheet.absoluteFill} contentFit="contain" onLoad={show} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: mark.colors.bg, alignItems: "center", justifyContent: "center", zIndex: 100 },
  mark: { width: SIZE, height: SIZE },
});
