import type { LatLng } from "@pedilo/domain";
import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import MapView, { Marker, PROVIDER_GOOGLE } from "react-native-maps";

import { Icon, type IconName } from "@/components/icon";
import type { CourierLocation } from "@/lib/courier-location";
import { DARK_MAP_STYLE } from "@/lib/map-style";
import { useColorSchemeName, useTheme } from "@/lib/theme";

/** Zoom de barrio cuando hay un solo punto. */
const DELTA = 0.012;

/**
 * Mapa del seguimiento (ADR 0022 y 0057): el local, la casa y, cuando lo hay, el repartidor. Se
 * encuadran todos y se reencuadra cuando el repartidor se mueve. `bottomInset` deja lugar a la
 * hoja que tapa la parte de abajo del mapa.
 */
export function OrderMap({
  store,
  home,
  courier,
  courierName,
  bottomInset = 0,
}: {
  store: LatLng | null;
  home: LatLng | null;
  courier: CourierLocation | null;
  courierName: string | null;
  bottomInset?: number;
}) {
  const t = useTheme();
  const scheme = useColorSchemeName();
  const map = useRef<MapView>(null);
  // Android dibuja los marcadores propios como imagen: se dejan de redibujar cuando ya se pintaron.
  const [tracksView, setTracksView] = useState(true);
  const points = [store, home, courier].filter((p): p is LatLng => p !== null);
  const first = points[0]!;
  const key = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join("|");

  useEffect(() => {
    if (points.length > 1) {
      map.current?.fitToCoordinates(
        points.map((p) => ({ latitude: p.lat, longitude: p.lng })),
        { edgePadding: { top: 96, right: 56, bottom: 56 + bottomInset, left: 56 }, animated: true },
      );
    }
    // `key` resume los puntos: se reencuadra solo cuando cambian.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, bottomInset]);

  useEffect(() => {
    const id = setTimeout(() => setTracksView(false), 800);
    return () => clearTimeout(id);
  }, []);

  const pin = (p: LatLng, icon: IconName, bg: string, fg: string, title: string) => (
    <Marker coordinate={{ latitude: p.lat, longitude: p.lng }} title={title} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={tracksView}>
      <View style={[styles.marker, { backgroundColor: bg }]}>
        <Icon name={icon} size={18} color={fg} />
      </View>
    </Marker>
  );

  return (
    <MapView
      ref={map}
      style={StyleSheet.absoluteFill}
      provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
      userInterfaceStyle={scheme}
      customMapStyle={scheme === "dark" ? DARK_MAP_STYLE : undefined}
      initialRegion={{ latitude: first.lat, longitude: first.lng, latitudeDelta: DELTA, longitudeDelta: DELTA }}
      mapPadding={{ top: 0, right: 0, bottom: bottomInset, left: 0 }}
      showsMyLocationButton={false}
      toolbarEnabled={false}
      rotateEnabled={false}
      pitchEnabled={false}
      accessibilityLabel={courier && courierName ? `Mapa con el local, tu casa y ${courierName}` : "Mapa con el local y tu casa"}
    >
      {store && pin(store, "store", t.text, t.background, "El local")}
      {home && pin(home, "home", t.text, t.background, "Tu dirección")}
      {courier && pin(courier, "delivery", t.primary, t.primaryText, courierName ?? "Repartidor")}
    </MapView>
  );
}

const styles = StyleSheet.create({
  marker: { width: 36, height: 36, borderRadius: 999, borderWidth: 3, borderColor: "#ffffff", alignItems: "center", justifyContent: "center" },
});
