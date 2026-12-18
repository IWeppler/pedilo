import { Image } from "expo-image";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";

import { useLaunchReady } from "@/lib/launch";

import mark from "../../assets/brand/mark.json";

/** Mismo ancho que `imageWidth` del splash nativo en app.json: así el cambio no se nota. */
const SIZE = 180;
/** Fundido del splash nativo sobre este, que es idéntico salvo por las calles. */
const HANDOFF = 200;
/** Las calles aparecen (0–200 ms) y la flecha se acomoda con un leve cambio de escala (200–450 ms). */
const MAP_IN = 200;
const SETTLE_IN = 250;
/** Con una conexión muy mala no se espera más que esto: la app sigue con su propia carga. */
const MAX_HOLD = 6_000;
/** Respiro para que el contenido recién llegado termine de dibujarse y no trabe la salida. */
const SETTLE = 120;
/** Arranca despacio hacia donde apunta (450–800 ms) y después acelera hasta salir (800–1100 ms). */
const START = 350;
const RUSH = 300;
/** Fundido hacia el inicio (1100–1300 ms). */
const FADE = 200;
/** Mientras se espera, el mapa avanza apenas: se siente que ya va en camino. */
const IDLE_DRIFT = 70;
/** Cuánto se corre el mapa en contra de la flecha al salir: menos que la flecha, como un fondo lejano. */
const EXIT_DRIFT = 140;
/** Hacia dónde apunta la flecha (de su centro a la punta). */
const { dx, dy } = mark.motion;

SplashScreen.setOptions({ duration: HANDOFF, fade: true });

/**
 * Entrada de la app (ADR 0074, «On my way»). Arranca como el splash nativo, la flecha sobre
 * petróleo, y se suman las calles del ícono. Mientras la primera pantalla carga, el mapa avanza
 * despacio. Cuando hay contenido, la flecha arranca hacia donde apunta y acelera hasta salir, y las
 * calles se corren al revés, como siguiendo a un repartidor. Sin textos, partículas ni destellos.
 * Con «reducir movimiento», solo un fundido.
 */
export function BrandSplash({ onDone }: { onDone: () => void }) {
  const reduce = useReducedMotion();
  const launchReady = useLaunchReady();
  const { width, height } = useWindowDimensions();
  const [shown, setShown] = useState(false);
  const [held, setHeld] = useState(false);
  const [expired, setExpired] = useState(false);
  const map = useSharedValue(0);
  const drift = useSharedValue(0);
  const scale = useSharedValue(1);
  const go = useSharedValue(0);
  const exit = useSharedValue(0);
  /** Hasta afuera de la pantalla desde el centro, en la dirección de la flecha. */
  const travel = Math.hypot(width, height) / 2 + SIZE;

  // El splash nativo se va cuando la marca de acá ya está cargada, nunca antes.
  const show = useCallback(() => setShown(true), []);
  useEffect(() => {
    const timer = setTimeout(show, 1_000);
    return () => clearTimeout(timer);
  }, [show]);

  useEffect(() => {
    if (!shown) return;
    void SplashScreen.hideAsync();
    if (!reduce) {
      map.value = withDelay(HANDOFF, withTiming(1, { duration: MAP_IN, easing: Easing.out(Easing.quad) }));
      scale.value = withDelay(
        HANDOFF + MAP_IN,
        withSequence(withTiming(0.94, { duration: 110, easing: Easing.out(Easing.quad) }), withTiming(1, { duration: SETTLE_IN - 110, easing: Easing.out(Easing.cubic) })),
      );
      // Avance lento y parejo mientras se espera: si la carga es rápida, casi no se nota.
      drift.set(withDelay(HANDOFF + MAP_IN, withTiming(IDLE_DRIFT, { duration: MAX_HOLD, easing: Easing.linear })));
    }
    const hold = setTimeout(() => setHeld(true), HANDOFF + (reduce ? 300 : MAP_IN + SETTLE_IN));
    const limit = setTimeout(() => setExpired(true), MAX_HOLD);
    return () => {
      clearTimeout(hold);
      clearTimeout(limit);
    };
  }, [shown, reduce, map, scale, drift]);

  const leaving = held && (launchReady || expired);

  useEffect(() => {
    if (!leaving) return;
    if (reduce) {
      exit.value = withTiming(1, { duration: 250 });
      const timer = setTimeout(onDone, 280);
      return () => clearTimeout(timer);
    }
    // Aceleración progresiva: arranca suave y termina disparada.
    go.value = withDelay(
      SETTLE,
      withSequence(withTiming(0.12, { duration: START, easing: Easing.in(Easing.quad) }), withTiming(1, { duration: RUSH, easing: Easing.in(Easing.cubic) })),
    );
    // `set`: el mismo valor lo anima el efecto de arriba (la regla del compilador no acepta `.value =` en los dos).
    drift.set(withDelay(SETTLE, withTiming(IDLE_DRIFT + EXIT_DRIFT, { duration: START + RUSH, easing: Easing.in(Easing.quad) })));
    exit.value = withDelay(SETTLE + START + RUSH - 60, withTiming(1, { duration: FADE, easing: Easing.out(Easing.quad) }));
    const timer = setTimeout(onDone, SETTLE + START + RUSH - 60 + FADE + 20);
    return () => clearTimeout(timer);
  }, [leaving, reduce, go, drift, exit, onDone]);

  const screen = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));
  // Las calles van en contra de la flecha: así parece que ella avanza sobre el mapa.
  const streets = useAnimatedStyle(() => ({
    opacity: map.value,
    transform: [{ translateX: -drift.value * dx }, { translateY: -drift.value * dy }],
  }));
  const arrow = useAnimatedStyle(() => ({
    transform: [{ translateX: go.value * dx * travel }, { translateY: go.value * dy * travel }, { scale: scale.value * (1 - go.value * 0.12) }],
  }));

  return (
    <Animated.View pointerEvents={leaving ? "none" : "auto"} style={[StyleSheet.absoluteFill, styles.screen, screen]} aria-hidden>
      {!leaving && <StatusBar style="light" />}
      <Animated.View style={[styles.streets, { width: width + PAD * 2, height: height + PAD * 2 }, streets]}>
        <Streets width={width + PAD * 2} height={height + PAD * 2} />
      </Animated.View>
      <Animated.View style={[styles.mark, arrow]}>
        <Image source={require("../../assets/images/splash-icon.png")} style={StyleSheet.absoluteFill} contentFit="contain" onLoad={show} />
      </Animated.View>
    </Animated.View>
  );
}

/** Lo que sobra alrededor de la pantalla para que el mapa se pueda correr sin mostrar el borde. */
const PAD = 260;
/** Cuadra de las calles: el mismo trazado que el fondo del ícono, a escala de pantalla. */
const BLOCK = 118;

/**
 * Calles geométricas del fondo del ícono (voyya-icon.svg): una grilla girada 24° y torcida −28°,
 * en un segundo tono del petróleo. Se dibuja una vez; la animación solo la mueve.
 */
function Streets({ width, height }: { width: number; height: number }) {
  const span = Math.hypot(width, height);
  const lines: string[] = [];
  for (let x = -span; x <= span * 2; x += BLOCK) lines.push(`M${x} ${-span} V${span * 2}`);
  for (let y = -span; y <= span * 2; y += BLOCK * 0.93) lines.push(`M${-span} ${y} H${span * 2}`);
  return (
    <Svg width={width} height={height}>
      <G transform={`rotate(24 ${width / 2} ${height / 2}) skewX(-28)`} stroke="#1fb3a6" strokeOpacity={0.09} strokeWidth={10} fill="none">
        <Path d={lines.join(" ")} />
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: mark.colors.bg, alignItems: "center", justifyContent: "center", zIndex: 100, overflow: "hidden" },
  streets: { position: "absolute", left: -PAD, top: -PAD },
  mark: { width: SIZE, height: SIZE },
});
