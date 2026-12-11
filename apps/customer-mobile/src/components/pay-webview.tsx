import { useState } from "react";
import { ActivityIndicator, Linking, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

import { useTheme } from "@/lib/theme";

/**
 * El formulario de pago de Mercado Pago dentro de la app. La página vuelve a `pedilo://…` al
 * terminar: eso cierra la pantalla. Otros esquemas (la app de Mercado Pago, `intent://`) se abren
 * afuera, porque el WebView no puede.
 */
export function PayWebView({ url, onDone }: { url: string; onDone: () => void }) {
  const t = useTheme();
  const [loading, setLoading] = useState(true);
  return (
    <View style={styles.fill}>
      <WebView
        source={{ uri: url }}
        style={[styles.fill, { backgroundColor: t.background }]}
        originWhitelist={["https://*", "http://*", "pedilo://*", "intent://*", "mercadopago://*"]}
        onLoadEnd={() => setLoading(false)}
        onShouldStartLoadWithRequest={(req) => {
          if (req.url.startsWith("pedilo://")) {
            onDone();
            return false;
          }
          if (/^https?:\/\//.test(req.url)) return true;
          void Linking.openURL(req.url).catch(() => {});
          return false;
        }}
        setSupportMultipleWindows={false}
        javaScriptEnabled
        domStorageEnabled
      />
      {loading && (
        <View style={[StyleSheet.absoluteFill, styles.loading, { backgroundColor: t.background }]} pointerEvents="none">
          <ActivityIndicator color={t.accent} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  loading: { alignItems: "center", justifyContent: "center" },
});
