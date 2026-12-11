import * as WebBrowser from "expo-web-browser";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { useTheme } from "@/lib/theme";

/** En la web no hay WebView: el pago se abre en una ventana aparte y al cerrarla se vuelve. */
export function PayWebView({ url, onDone }: { url: string; onDone: () => void }) {
  const t = useTheme();
  useEffect(() => {
    void WebBrowser.openAuthSessionAsync(url, "pedilo://").finally(onDone);
  }, [url, onDone]);
  return (
    <View style={styles.center}>
      <ActivityIndicator color={t.accent} />
    </View>
  );
}

const styles = StyleSheet.create({ center: { flex: 1, alignItems: "center", justifyContent: "center" } });
