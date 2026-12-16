import { ApiError, unwrap } from "@pedilo/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Text, TextInput } from "@/components/text";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { space, useTheme } from "@/lib/theme";

/**
 * Calificar el retiro en el comercio (ADR 0044): si estaba listo, el trato, el embalaje. El
 * comercio ve el promedio y los comentarios sin saber quién calificó. Una vez por reparto.
 */
export function PickupRating({ deliveryId, merchantName, given }: { deliveryId: string; merchantName: string; given: number | null }) {
  const t = useTheme();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/v1/courier/deliveries/{deliveryId}/pickup-rating", {
          params: { path: { deliveryId } },
          body: { stars, comment: comment.trim() || null },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["courier", "deliveries"] }),
    onError: (err) => setError(err instanceof ApiError ? err.message : "Sin conexión. Probá de nuevo."),
  });

  const done = given ?? (send.isSuccess ? stars : null);
  if (done !== null) {
    return (
      <Text style={{ color: t.muted, fontSize: 13 }} accessibilityLabel={`Calificaste el retiro con ${done} de 5 estrellas`}>
        Retiro: <Text style={{ color: t.accent }}>{"★".repeat(done)}</Text>
        <Text style={{ color: t.border }}>{"★".repeat(5 - done)}</Text>
      </Text>
    );
  }

  if (!open) {
    return (
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Calificar el retiro en ${merchantName}`}
        style={({ pressed }) => [styles.open, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={{ color: t.text, fontSize: 15, fontWeight: "600", textDecorationLine: "underline" }}>Calificar el retiro</Text>
      </Pressable>
    );
  }

  return (
    <View style={styles.box}>
      <Text style={{ color: t.muted, fontSize: 13 }}>¿Cómo fue el retiro en {merchantName}?</Text>
      <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel="Calificación del retiro de 1 a 5 estrellas">
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            accessibilityRole="radio"
            accessibilityState={{ checked: stars === n }}
            accessibilityLabel={`${n} ${n === 1 ? "estrella" : "estrellas"}`}
            onPress={() => setStars(n)}
            hitSlop={4}
          >
            <Text style={{ fontSize: 28, color: n <= stars ? t.accent : t.border }}>★</Text>
          </Pressable>
        ))}
      </View>
      {stars > 0 && (
        <>
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder="¿Estaba listo? ¿Bien embalado? (opcional)"
            placeholderTextColor={t.muted}
            accessibilityLabel="Comentario sobre el retiro"
            maxLength={500}
            style={[styles.input, { backgroundColor: t.surface, color: t.text, borderColor: t.border }]}
          />
          <Button label={send.isPending ? "Enviando…" : "Calificar retiro"} onPress={() => send.mutate()} disabled={send.isPending} />
        </>
      )}
      {error && <Text style={{ color: t.danger, fontSize: 13 }}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  open: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  box: { gap: space.xs },
  stars: { flexDirection: "row", gap: space.xs },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: 15 },
});
