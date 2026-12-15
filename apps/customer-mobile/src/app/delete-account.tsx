import { ApiError, unwrap } from "@pedilo/api-client";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon, type IconName } from "@/components/icon";
import { Text } from "@/components/text";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCart } from "@/lib/cart";
import { useMyOrders } from "@/lib/my-orders";
import { font, radius, space, useTheme } from "@/lib/theme";

/**
 * Eliminar la cuenta (lo exigen Apple y Google; backlog 1.7). Doble confirmación en la misma
 * pantalla: primero se explica qué se borra y qué queda, después se confirma. Al terminar se
 * olvida todo lo guardado en el teléfono y se cierra la sesión.
 */
export default function DeleteAccountScreen() {
  const t = useTheme();
  const router = useRouter();
  const { signOut } = useAuth();
  const { clear: clearCart } = useCart();
  const { forgetAll } = useMyOrders();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));

  const deleteAccount = useMutation({
    mutationFn: () => unwrap(api.DELETE("/v1/customer/me", {})),
    onSuccess: async () => {
      clearCart();
      forgetAll();
      await signOut();
    },
    onError: (err) => {
      setConfirming(false);
      // Los motivos de la API (pedido en curso, cuenta de comercio, falla al cerrar el acceso) ya vienen en palabras del cliente.
      setError(err instanceof ApiError ? err.message : "No pudimos eliminar la cuenta. Revisá tu conexión y probá de nuevo.");
    },
  });

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: t.background }]}>
      <View style={styles.topBar}>
        <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
          Eliminar cuenta
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={close} hitSlop={8} style={[styles.close, { backgroundColor: t.surface }]}>
          <Icon name="close" size={20} color={t.text} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.lead, { color: t.text }]}>Si eliminás tu cuenta, no se puede recuperar.</Text>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Se borra</Text>
          <Point icon="person" text="Tu nombre, tu teléfono y tu email" />
          <Point icon="location" text="Tus direcciones guardadas" />
          <Point icon="star" text="Los comentarios de tus calificaciones" />
          <Point icon="bell" text="Los avisos de tus pedidos en este teléfono" />
        </View>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Queda, sin tus datos</Text>
          <Point icon="orders" text="Tus pedidos, para que el comercio pueda llevar sus cuentas. No van a tener tu nombre, teléfono ni dirección." />
          <Point icon="star" text="Las estrellas que pusiste, en el promedio del comercio" />
        </View>

        <Text style={{ color: t.muted }}>Si tenés un pedido en curso, esperá a que termine para eliminar la cuenta.</Text>
      </ScrollView>

      <View style={[styles.footer, { borderColor: t.border }]} accessibilityLiveRegion="polite">
        {error && <Text style={{ color: t.danger, fontWeight: "600" }}>{error}</Text>}
        {confirming ? (
          <>
            <Text style={[styles.confirmText, { color: t.text }]}>¿Seguro? Esta acción no se puede deshacer.</Text>
            <Pressable
              accessibilityRole="button"
              disabled={deleteAccount.isPending}
              onPress={() => {
                setError(null);
                deleteAccount.mutate();
              }}
              style={({ pressed }) => [styles.danger, { backgroundColor: t.danger, opacity: deleteAccount.isPending ? 0.6 : pressed ? 0.85 : 1 }]}
            >
              <Text style={[styles.dangerText, { color: t.primaryText }]}>{deleteAccount.isPending ? "Eliminando…" : "Sí, eliminar mi cuenta"}</Text>
            </Pressable>
            <Button label="Cancelar" variant="outline" onPress={() => setConfirming(false)} disabled={deleteAccount.isPending} />
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setError(null);
              setConfirming(true);
            }}
            style={({ pressed }) => [styles.danger, { backgroundColor: t.dangerBg, opacity: pressed ? 0.85 : 1 }]}
          >
            <Text style={[styles.dangerText, { color: t.danger }]}>Eliminar mi cuenta</Text>
          </Pressable>
        )}
      </View>
    </SafeAreaView>
  );
}

function Point({ icon, text }: { icon: IconName; text: string }) {
  const t = useTheme();
  return (
    <View style={styles.point}>
      <Icon name={icon} size={18} color={t.muted} />
      <Text style={{ color: t.text, flex: 1, fontSize: 15 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingVertical: space.sm },
  title: { fontFamily: font.display, fontSize: 24, fontWeight: "800", letterSpacing: -0.4 },
  close: { width: 38, height: 38, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  content: { padding: space.lg, gap: space.lg },
  lead: { fontSize: 16, fontWeight: "600" },
  card: { borderRadius: radius.md, padding: space.lg, gap: space.md },
  cardTitle: { fontFamily: font.display, fontSize: 17, fontWeight: "700" },
  point: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: space.sm },
  confirmText: { fontSize: 15, fontWeight: "700", textAlign: "center" },
  danger: { borderRadius: radius.pill, height: 52, alignItems: "center", justifyContent: "center" },
  dangerText: { fontFamily: font.display, fontSize: 16, fontWeight: "700" },
});
