import { ApiError, type Order } from "@pedilo/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Icon } from "@/components/icon";
import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { Button } from "@/components/ui";
import { API_URL } from "@/lib/config";
import { space, type Theme } from "@/lib/theme";

/**
 * Comprobante de la transferencia (opcional, ADR 0043): una captura de la app del banco. Le sirve
 * al comercio para encontrar el pago, pero no lo prueba: igual lo confirma cuando lo ve en su cuenta.
 * Subir otro reemplaza al anterior.
 */
export function TransferReceipt({ order, token, t }: { order: Order; token: string; t: Theme }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const receipt = order.transferReceipt;

  const upload = useMutation({
    mutationFn: async () => {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
      if (picked.canceled || !picked.assets[0]) return null;
      const asset = picked.assets[0];
      const body = new FormData();
      // React Native acepta { uri, name, type } como archivo en FormData.
      body.append("file", { uri: asset.uri, name: asset.fileName ?? "comprobante.jpg", type: asset.mimeType ?? "image/jpeg" } as unknown as Blob);
      const res = await fetch(`${API_URL}/v1/public/orders/${order.id}/transfer-receipt`, {
        method: "PUT",
        headers: { "x-order-token": token },
        body,
      });
      const json = (await res.json()) as Order & { error?: { message: string } };
      if (!res.ok) throw new ApiError(res.status, "UPLOAD", json.error?.message ?? "No pudimos subir el comprobante");
      return json;
    },
    onSuccess: (data) => {
      if (!data) return;
      setError(null);
      queryClient.setQueryData(["order", order.id], data);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Sin conexión. Probá de nuevo."),
  });

  return (
    <View style={styles.box}>
      {receipt ? (
        <View style={styles.row}>
          <Photo url={receipt.url} style={styles.thumb} accessibilityLabel="Comprobante de la transferencia" />
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.row}>
              <Icon name="check" size={16} color={t.success} />
              <Text style={{ color: t.text, fontWeight: "700" }}>Comprobante enviado</Text>
            </View>
            <Text style={{ color: t.muted, fontSize: 13 }}>El comercio lo ve en el pedido. Igual confirma cuando la transferencia le llega.</Text>
          </View>
        </View>
      ) : (
        <Text style={{ color: t.muted, fontSize: 13 }}>
          ¿Ya transferiste? Si querés, mandale la captura al comercio para que encuentre tu pago más rápido.
        </Text>
      )}
      <Button
        label={upload.isPending ? "Subiendo…" : receipt ? "Cambiar comprobante" : "Subir comprobante"}
        variant="outline"
        onPress={() => upload.mutate()}
        disabled={upload.isPending}
      />
      {error && <Text style={{ color: t.danger, fontWeight: "600" }}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.sm, marginTop: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  thumb: { width: 56, height: 96, borderRadius: 8 },
});
