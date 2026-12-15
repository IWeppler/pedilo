import { ApiError, unwrap } from "@pedilo/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { addressTitle, localArgentinePhone } from "@pedilo/domain";

import { Icon } from "@/components/icon";
import { Text, TextInput } from "@/components/text";
import { Button } from "@/components/ui";
import { moveGuestAddressesToAccount, useDeliveryAddress } from "@/lib/addresses";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { font, radius, space, useTheme } from "@/lib/theme";

type Profile = { displayName: string; phone: string };

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Nombre y teléfono de la cuenta (ADR 0026): con esto el checkout no vuelve a pedir nada. Lo usan
 * el registro (la primera vez, casi siempre al confirmar el primer pedido) y «Tus datos». El
 * registro no pide direcciones (ADR 0072): las que cargó sin cuenta pasan solas a la cuenta, y las
 * demás se suman en «¿Desde dónde pedís?».
 */
export function ProfileForm({ initial, onDone }: { initial: Profile | null; onDone?: () => void }) {
  const t = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, suggestedName, signOut } = useAuth();
  const { addresses: guestAddresses, guest, selected, select, setGuestAddresses } = useDeliveryAddress();
  const editing = initial !== null;
  const [name, setName] = useState(initial?.displayName ?? suggestedName);
  // Si entró con el celular, ese número ya está verificado (ADR 0077): viene cargado.
  const [phone, setPhone] = useState(initial?.phone ?? localArgentinePhone(user?.phone));
  const [error, setError] = useState<string | null>(null);
  // Las del celular, solo mientras no hay cuenta registrada.
  const toMove = !editing && guest ? guestAddresses : [];

  const save = useMutation({
    mutationFn: async () => {
      const profile = await unwrap(api.PUT("/v1/customer/me", { body: { displayName: name.trim(), phone: phone.trim() } }));
      if (editing || toMove.length === 0) return profile;
      const moved = await moveGuestAddressesToAccount(toMove, selected?.id ?? null, profile.addresses);
      if (moved) select(moved);
      await setGuestAddresses([]);
      return unwrap(api.GET("/v1/customer/me"));
    },
    onSuccess: (data) => {
      // Al quedar registrado, vuelve a donde estaba (por ejemplo, a confirmar el pedido).
      queryClient.setQueryData(["customer", "me"], data);
      onDone?.();
    },
    onError: (err) =>
      setError(
        err instanceof ApiError && err.status === 400
          ? "Revisá el nombre (al menos 2 letras) y el teléfono (con característica)."
          : "No pudimos guardar tus datos. Revisá tu conexión y probá de nuevo.",
      ),
  });

  const ready = name.trim().length >= 2 && digits(phone).length >= 8;

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: t.background }]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {editing && onDone && (
          <View style={styles.topBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar"
              onPress={onDone}
              hitSlop={8}
              style={[styles.close, { backgroundColor: t.surface }]}
            >
              <Icon name="close" size={20} color={t.text} />
            </Pressable>
          </View>
        )}
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
            {editing ? "Tus datos" : "Un paso más"}
          </Text>
          <Text style={[styles.subtitle, { color: t.muted }]}>
            {editing ? "Los usamos en todos tus pedidos." : "Para que el comercio y el repartidor sepan a quién le llevan el pedido."}
          </Text>

          <Field label="Nombre y apellido" value={name} onChange={setName} autoComplete="name" />
          <Field
            label="Teléfono"
            hint="Para que el comercio o el repartidor te puedan llamar."
            value={phone}
            onChange={setPhone}
            placeholder="3491 555-123"
            keyboardType="phone-pad"
            autoComplete="tel"
          />

          {editing ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/address")}
              style={({ pressed }) => [styles.linkRow, { backgroundColor: t.surface, opacity: pressed ? 0.75 : 1 }]}
            >
              <Icon name="location" size={20} color={t.text} />
              <Text style={{ color: t.text, fontSize: 16, fontWeight: "700", flex: 1 }}>Tus direcciones</Text>
              <Icon name="chevronRight" size={18} color={t.muted} />
            </Pressable>
          ) : (
            toMove.length > 0 && (
              <View style={[styles.linkRow, { backgroundColor: t.surface }]}>
                <Icon name="location" size={20} color={t.text} />
                <Text style={{ color: t.text, flex: 1 }}>
                  Guardamos en tu cuenta {toMove.length === 1 ? "tu dirección" : "tus direcciones"}:{" "}
                  <Text style={{ fontWeight: "700" }}>{toMove.map((a) => addressTitle(a)).join(" · ")}</Text>
                </Text>
              </View>
            )
          )}

          {error && (
            <View style={[styles.notice, { backgroundColor: t.dangerBg }]} accessibilityLiveRegion="polite">
              <Icon name="warning" size={18} color={t.danger} />
              <Text style={{ color: t.danger, flex: 1, fontWeight: "600" }}>{error}</Text>
            </View>
          )}

          <Button
            label={save.isPending ? "Guardando…" : editing ? "Guardar" : "Continuar"}
            onPress={() => {
              setError(null);
              save.mutate();
            }}
            disabled={!ready || save.isPending}
            style={{ marginTop: space.sm }}
          />
          <Pressable accessibilityRole="button" onPress={() => void signOut()} hitSlop={8} style={styles.signOut}>
            <Text style={{ color: t.muted, fontWeight: "600", textDecorationLine: "underline" }}>
              {user?.email ? `Salir de ${user.email}` : "Salir"}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({
  label,
  hint,
  value,
  onChange,
  placeholder,
  keyboardType,
  autoComplete,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  keyboardType?: "phone-pad" | "default";
  autoComplete?: "name" | "tel";
}) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: t.muted, fontSize: 13, fontWeight: "600" }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={t.muted}
        accessibilityLabel={label}
        keyboardType={keyboardType ?? "default"}
        autoComplete={autoComplete}
        style={[styles.input, { backgroundColor: t.surface, color: t.text }]}
      />
      {hint && <Text style={{ color: t.muted, fontSize: 13 }}>{hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.lg, paddingTop: space.sm },
  close: { width: 38, height: 38, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  content: { padding: space.lg, paddingTop: space.xl, gap: space.md, paddingBottom: space.xl },
  title: { fontFamily: font.display, fontSize: 32, lineHeight: 36, fontWeight: "800", letterSpacing: -0.6 },
  subtitle: { fontSize: 16, lineHeight: 23, marginBottom: space.sm, maxWidth: 360 },
  linkRow: { flexDirection: "row", alignItems: "center", gap: space.md, borderRadius: radius.md, padding: space.md },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16 },
  notice: { flexDirection: "row", gap: space.sm, alignItems: "center", borderRadius: radius.md, padding: space.md },
  signOut: { alignSelf: "center", paddingVertical: space.sm },
});
