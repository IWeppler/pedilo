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
import { font, radius, space, useTheme } from "@/lib/theme";

/**
 * Eliminar la cuenta del repartidor (lo exigen Apple y Google; ADR 0078). Doble confirmación en la
 * misma pantalla: primero se explica qué se borra y qué queda, después se confirma. Al terminar se
 * cierra la sesión.
 */
export default function DeleteAccountScreen() {
  const t = useTheme();
  const router = useRouter();
  const { signOut } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));

  const deleteAccount = useMutation({
    mutationFn: () => unwrap(api.DELETE("/v1/courier/me", {})),
    onSuccess: () => signOut({ accountDeleted: true }),
    onError: (err) => {
      setConfirming(false);
      // Los motivos de la API (envío en curso, deuda con un comercio, cuenta de comercio) ya vienen en palabras del repartidor.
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
          <Point icon="location" text="Tu ubicación, si quedaba alguna guardada" />
          <Point icon="chat" text="Tus chats con clientes y los comentarios de tus calificaciones" />
          <Point icon="bell" text="Los avisos de ofertas" />
          <Point icon="cart" text="Si también comprás en Voyya con este email, esa cuenta y sus direcciones" />
        </View>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Queda, sin tus datos</Text>
          <Point icon="orders" text="Tus envíos y los pagos registrados, para que los comercios puedan llevar sus cuentas. No van a tener tu nombre ni tu teléfono." />
        </View>

        <Text style={{ color: t.muted }}>Si un comercio te debe plata, cobrala antes. No vas a poder eliminar la cuenta con un envío en curso o si le debés efectivo a un comercio.</Text>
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
