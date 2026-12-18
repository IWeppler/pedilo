import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import { Icon } from "@/components/icon";
import { Text } from "@/components/text";
import { getOfflineStatus, subscribeNetworkStatus } from "@/lib/network-status";
import { space, useTheme } from "@/lib/theme";

/**
 * Se muestra cuando una llamada a la API falla por conectividad; se oculta al recuperar respuesta.
 * Corto a propósito: un renglón, para no tapar la pantalla.
 */
export function ConnectionBanner() {
  const t = useTheme();
  const offline = useSyncExternalStore(subscribeNetworkStatus, getOfflineStatus, () => false);
  if (!offline) return null;

  return (
    <View accessibilityRole="alert" accessibilityLabel="Sin conexión" style={[styles.banner, { backgroundColor: t.dangerBg }]}>
      <Icon name="offline" size={15} color={t.danger} />
      <Text style={[styles.text, { color: t.danger }]}>Sin conexión</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: space.md, paddingVertical: 6 },
  text: { fontSize: 13, fontWeight: "600" },
});
