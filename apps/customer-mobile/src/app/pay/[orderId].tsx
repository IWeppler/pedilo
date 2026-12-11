import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon } from "@/components/icon";
import { PayWebView } from "@/components/pay-webview";
import { Text } from "@/components/text";
import { cardPaymentUrl } from "@/lib/card-payment";
import { font, space, useTheme } from "@/lib/theme";

/**
 * Pago con tarjeta o con la cuenta de Mercado Pago sin salir de la app (ADR 0071). Si se cierra
 * sin pagar, el pedido sigue esperando el pago y se puede retomar desde su seguimiento.
 */
export default function PayScreen() {
  const t = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { orderId, t: token } = useLocalSearchParams<{ orderId: string; t: string }>();

  const close = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["order", orderId] });
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/order/[id]", params: { id: orderId } });
  }, [orderId, queryClient, router]);

  return (
    <SafeAreaView edges={["top", "bottom"]} style={[styles.screen, { backgroundColor: t.background }]}>
      <View style={[styles.header, { borderBottomColor: t.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
            Pagar pedido
          </Text>
          <View style={styles.secure}>
            <Icon name="lock" size={13} color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 13 }}>Pago protegido por Mercado Pago</Text>
          </View>
        </View>
        <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Cerrar" hitSlop={10} style={styles.close}>
          <Icon name="close" color={t.text} />
        </Pressable>
      </View>
      {orderId && token ? <PayWebView url={cardPaymentUrl(orderId, token)} onDone={close} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontFamily: font.display, fontSize: 18, fontWeight: "700" },
  secure: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  close: { padding: 4 },
});
