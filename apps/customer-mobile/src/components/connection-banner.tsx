import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import { Text } from "@/components/text";
import { getOfflineStatus, subscribeNetworkStatus } from "@/lib/network-status";
import { space, useTheme } from "@/lib/theme";

/** Se muestra cuando una llamada a la API falla por conectividad; se oculta al recuperar respuesta. */
export function ConnectionBanner() {
  const t = useTheme();
  const offline = useSyncExternalStore(subscribeNetworkStatus, getOfflineStatus, () => false);
  if (!offline) return null;

  return (
    <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: t.dangerBg }]}>
      <Text style={[styles.text, { color: t.danger }]}>Sin conexión con Pedilo. Si ya abriste un comercio, podés consultar su carta guardada. No se pueden confirmar pedidos.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { paddingHorizontal: space.md, paddingVertical: space.sm },
  text: { fontSize: 13, fontWeight: "600", textAlign: "center" },
});
