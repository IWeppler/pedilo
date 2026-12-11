import { type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { radius, space, useTheme } from "@/lib/theme";

/** Cuánto pisa la hoja al mapa cuando está abierta: deja ver las esquinas redondeadas. */
const OVERLAP = 20;
/** Con esta velocidad (px/s) un gesto corto alcanza para abrir o bajar la hoja. */
const FLING = 500;

/**
 * Seguimiento del pedido (ADR 0057): el mapa ocupa toda la pantalla detrás y la hoja con el detalle
 * se desliza encima. Dos posiciones:
 * - abierta (al entrar): el mapa arriba, el detalle abajo;
 * - baja: solo `header` (estado, hora y pasos) y el mapa entero.
 * Se arrastra desde la manija y el encabezado (el resto hace scroll); tocar la manija también
 * alterna, para quien no arrastra. `renderMap` recibe cuánto tapa la hoja, para encuadrar ahí arriba.
 */
export function TrackingSheet({
  renderMap,
  header,
  children,
  mapFraction = 0.4,
}: {
  renderMap: (bottomInset: number) => ReactNode;
  header: ReactNode;
  children: ReactNode;
  mapFraction?: number;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const top = Math.round(height * mapFraction) - OVERLAP;
  const sheetHeight = height - top;
  const [headerHeight, setHeaderHeight] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  // Hasta medir el encabezado no se puede bajar (no se sabe cuánto dejar a la vista).
  const collapsedY = headerHeight > 0 ? Math.max(0, sheetHeight - headerHeight - insets.bottom - space.sm) : 0;

  const y = useSharedValue(0);
  const start = useSharedValue(0);
  const settle = (down: boolean) => {
    "worklet";
    const target = down ? collapsedY : 0;
    y.value = reduced ? withTiming(target, { duration: 0 }) : withSpring(target, { damping: 22, stiffness: 220, mass: 0.9 });
  };
  /** Desde el gesto (hilo de la interfaz). */
  const snapFromGesture = (down: boolean) => {
    "worklet";
    settle(down);
    scheduleOnRN(setCollapsed, down);
  };
  /** Desde el toque en la manija. */
  const toggle = () => {
    settle(!collapsed);
    setCollapsed(!collapsed);
  };

  const pan = usePanGesture({
    activeOffsetY: [-8, 8],
    failOffsetX: [-20, 20],
    onBegin: () => {
      "worklet";
      start.value = y.value;
    },
    onUpdate: (e) => {
      "worklet";
      // Fuera de los topes se resiste un poco, como una goma.
      const next = start.value + e.translationY;
      y.value = next < 0 ? next / 4 : next > collapsedY ? collapsedY + (next - collapsedY) / 4 : next;
    },
    onDeactivate: (e) => {
      "worklet";
      if (e.velocityY > FLING) snapFromGesture(true);
      else if (e.velocityY < -FLING) snapFromGesture(false);
      else snapFromGesture(y.value > collapsedY / 2);
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const onHeaderLayout = (e: LayoutChangeEvent) => setHeaderHeight(Math.round(e.nativeEvent.layout.height));

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      <View style={StyleSheet.absoluteFill}>{renderMap(collapsed ? sheetHeight - collapsedY : sheetHeight - OVERLAP)}</View>
      <Animated.View style={[styles.sheet, { top, backgroundColor: t.background }, sheetStyle]}>
        <GestureDetector gesture={pan}>
          <View onLayout={onHeaderLayout} style={styles.head}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={collapsed ? "Ver el detalle del pedido" : "Ver el mapa entero"}
              onPress={toggle}
              hitSlop={{ top: 12, bottom: 12, left: 60, right: 60 }}
              style={styles.grabberHit}
            >
              <View style={[styles.grabber, { backgroundColor: t.border }]} />
            </Pressable>
            {header}
          </View>
        </GestureDetector>
        <View style={{ flex: 1 }}>{children}</View>
      </Animated.View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, overflow: "hidden" },
  head: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  grabberHit: { alignSelf: "center", paddingVertical: space.sm },
  grabber: { width: 40, height: 4, borderRadius: 2 },
});
