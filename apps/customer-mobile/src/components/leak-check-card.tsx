import { ApiError, unwrap } from "@pedilo/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text } from "@/components/text";
import { api } from "@/lib/api";
import { font, radius, space, useTheme } from "@/lib/theme";

type Answer = "DELIVERED" | "NOT_DELIVERED";

/**
 * Control de fugas (ADR 0038): el comercio canceló o rechazó el pedido y le preguntamos al cliente si
 * se lo entregaron igual. Una sola respuesta; el comercio no la ve.
 */
export function LeakCheckCard({
  orderId,
  token,
  merchantName,
  answer,
  askable,
}: {
  orderId: string;
  token: string;
  merchantName: string;
  answer: Answer | null;
  askable: boolean;
}) {
  const t = useTheme();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: (delivered: boolean) =>
      unwrap(
        api.POST("/v1/public/orders/{orderId}/leak-check", {
          params: { path: { orderId }, header: { "x-order-token": token } },
          body: { delivered },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["order", orderId] }),
    onError: (err) => setError(err instanceof ApiError ? err.message : "No pudimos mandar tu respuesta. Probá de nuevo."),
  });

  const sent = send.data?.answer ?? answer;
  if (sent) {
    return (
      <View style={[styles.card, { backgroundColor: t.surface }]} accessibilityLiveRegion="polite">
        <Text style={[styles.title, { color: t.text }]}>Gracias por contarnos</Text>
        <Text style={{ color: t.muted }}>
          {sent === "DELIVERED" ? "Lo revisamos con el comercio. No hace falta que hagas nada más." : "Queda registrado que no te lo entregaron."}
        </Text>
      </View>
    );
  }
  if (!askable) return null;

  return (
    <View style={[styles.card, { backgroundColor: t.surface }]}>
      <Text style={[styles.title, { color: t.text }]}>¿Te entregaron el pedido igual?</Text>
      <Text style={{ color: t.muted }}>
        {merchantName} canceló este pedido. Si te lo llevaron de todas formas, avisanos: nos ayuda a que los pedidos sigan pasando por Pedilo.
      </Text>
      <View style={styles.actions}>
        {[
          { label: "Sí, me lo entregaron", delivered: true },
          { label: "No", delivered: false },
        ].map((o) => (
          <Pressable
            key={o.label}
            accessibilityRole="button"
            disabled={send.isPending}
            onPress={() => {
              setError(null);
              send.mutate(o.delivered);
            }}
            style={({ pressed }) => [styles.option, { backgroundColor: t.background, opacity: send.isPending ? 0.5 : pressed ? 0.8 : 1 }]}
          >
            <Text style={[styles.optionText, { color: t.text }]}>{o.label}</Text>
          </Pressable>
        ))}
      </View>
      {error && <Text style={{ color: t.danger, fontWeight: "600" }}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.sm },
  title: { fontFamily: font.display, fontSize: 18, fontWeight: "700" },
  actions: { flexDirection: "row", gap: space.sm, marginTop: space.xs },
  option: { flex: 1, borderRadius: radius.pill, paddingVertical: 12, alignItems: "center" },
  optionText: { fontSize: 15, fontWeight: "700" },
});
