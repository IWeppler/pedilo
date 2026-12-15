import { addressTitle } from "@pedilo/domain";
import { unwrap } from "@pedilo/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon, type IconName } from "@/components/icon";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { Text } from "@/components/text";
import { useAccount } from "@/lib/account";
import { useDeliveryAddress } from "@/lib/addresses";
import { analyticsAccountIs, setAnalyticsOptOut } from "@/lib/analytics";
import { api, useCustomerProfile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCity } from "@/lib/city";
import { privacyPolicyUrl } from "@/lib/config";
import { setSoundsEnabled, useSoundsEnabled } from "@/lib/sounds";
import { type AppearancePreference, font, radius, setAppearance, space, useAppearance, useTheme } from "@/lib/theme";

/**
 * Pestaña «Cuenta»: quién sos y lo que podés configurar (datos, dirección, ciudad, avisos). Sin
 * cuenta (ADR 0072): la invitación a ingresar y lo que se guarda en el celular.
 */
export default function ProfileScreen() {
  const { registered, checking } = useAccount();
  if (!registered && !checking) return <GuestProfile />;
  return <AccountProfile />;
}

function GuestProfile() {
  const t = useTheme();
  const router = useRouter();
  const { city } = useCity();
  const { addresses } = useDeliveryAddress();
  const sounds = useSoundsEnabled();
  return (
    <SafeAreaView edges={["top"]} style={[styles.screen, { backgroundColor: t.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <SignInPrompt
          icon="person"
          reason="orders"
          title="Ingresá a Voyya"
          lede="Con tu cuenta pedís sin volver a cargar tus datos, guardás tus favoritos y seguís tus pedidos."
        />
        <Group>
          <Item
            icon="location"
            label="Tus direcciones"
            detail={addresses.length ? addresses.map((a) => addressTitle(a)).join(" · ") : "Sin cargar"}
            onPress={() => router.push("/address")}
          />
          <Item icon="map" label="Ciudad" detail={city?.name ?? "Sin elegir"} onPress={() => router.push("/city")} />
          <View style={styles.item}>
            <Icon name="sound" size={22} color={t.text} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.itemLabel, { color: t.text }]}>Sonidos y vibración</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Al confirmar un pedido</Text>
            </View>
            <Switch
              value={sounds}
              onValueChange={setSoundsEnabled}
              accessibilityLabel="Sonidos y vibración"
              trackColor={{ true: t.accent, false: t.border }}
            />
          </View>
          <AppearanceRow />
        </Group>
        {privacyPolicyUrl && (
          <Group>
            <PrivacyItem last />
          </Group>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function AccountProfile() {
  const t = useTheme();
  const router = useRouter();
  const { user, signOut } = useAuth();
  const profile = useCustomerProfile(true).data;
  const { city } = useCity();
  const sounds = useSoundsEnabled();
  const queryClient = useQueryClient();
  // «No compartir datos de uso» (backlog 19.7, ADR 0062): se apaga en el celular al instante y en la API.
  const shareUsage = useMutation({
    mutationFn: (share: boolean) => unwrap(api.PUT("/v1/customer/me/analytics", { body: { optOut: !share } })),
    onMutate: (share) => { if (!share && analyticsAccountIs(user?.id)) setAnalyticsOptOut(true); },
    onSuccess: (data) => {
      if (!analyticsAccountIs(user?.id)) return;
      queryClient.setQueryData(["customer", "me"], data);
      setAnalyticsOptOut(data.analyticsOptOut);
    },
    onError: () => { if (analyticsAccountIs(user?.id)) setAnalyticsOptOut(profile?.analyticsOptOut ?? false); },
  });
  const sharing = shareUsage.isPending ? shareUsage.variables : !(profile?.analyticsOptOut ?? false);

  return (
    <SafeAreaView edges={["top"]} style={[styles.screen, { backgroundColor: t.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.who}>
          <View style={[styles.avatar, { backgroundColor: t.accentSoft }]}>
            <Text style={[styles.avatarText, { color: t.accent }]}>{(profile?.displayName ?? user?.email ?? "?").trim().charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.name, { color: t.text }]} numberOfLines={1} accessibilityRole="header">
              {profile?.displayName ?? "Tu cuenta"}
            </Text>
            {user?.email && (
              <Text style={{ color: t.muted, fontSize: 14 }} numberOfLines={1}>
                {user.email}
              </Text>
            )}
          </View>
        </View>

        <Group>
          <Item icon="heartFilled" label="Favoritos" detail="Tus comercios guardados" onPress={() => router.push({ pathname: "/favorites" } as never)} />
          <Item icon="person" label="Tus datos" detail={profile ? `${profile.displayName} · ${profile.phone}` : undefined} onPress={() => router.push("/account")} />
          <Item
            icon="location"
            label="Tus direcciones"
            detail={profile?.addresses.length ? profile.addresses.map((a) => addressTitle(a)).join(" · ") : "Sin cargar"}
            onPress={() => router.push("/address")}
          />
          <Item icon="map" label="Ciudad" detail={city?.name ?? "Sin elegir"} onPress={() => router.push("/city")} />
          <Item icon="bell" label="Avisos" detail="Cómo van tus pedidos" onPress={() => router.push("/notifications")} />
          <View style={styles.item}>
            <Icon name="sound" size={22} color={t.text} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.itemLabel, { color: t.text }]}>Sonidos y vibración</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Al confirmar un pedido</Text>
            </View>
            <Switch
              value={sounds}
              onValueChange={setSoundsEnabled}
              accessibilityLabel="Sonidos y vibración"
              trackColor={{ true: t.accent, false: t.border }}
            />
          </View>
          <AppearanceRow />
        </Group>

        <Group>
          <View style={styles.item}>
            <Icon name="chart" size={22} color={t.text} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.itemLabel, { color: t.text }]}>Compartir datos de uso</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>
                Qué pantallas usás, sin tu nombre, teléfono ni dirección. Nos ayuda a mejorar la app.
              </Text>
            </View>
            <Switch
              value={sharing}
              onValueChange={(v) => shareUsage.mutate(v)}
              disabled={!profile || shareUsage.isPending}
              accessibilityLabel="Compartir datos de uso"
              trackColor={{ true: t.accent, false: t.border }}
            />
          </View>
          {shareUsage.isError && <Text accessibilityRole="alert" style={{ color: t.danger, padding: space.md }}>No pudimos guardar tu preferencia. Revisá tu conexión y probá de nuevo.</Text>}
        </Group>

        <Group>
          <PrivacyItem />
          <Item icon="logout" label="Salir" onPress={() => void signOut()} />
          <Item icon="trash" label="Eliminar cuenta" onPress={() => router.push("/delete-account")} last />
        </Group>
      </ScrollView>
    </SafeAreaView>
  );
}

const APPEARANCE: { value: AppearancePreference; label: string }[] = [
  { value: "system", label: "Automático" },
  { value: "light", label: "Claro" },
  { value: "dark", label: "Oscuro" },
];

/** Claro u oscuro (ADR 0073). «Automático» sigue al celular. */
function AppearanceRow() {
  const t = useTheme();
  const current = useAppearance();
  return (
    <View style={[styles.item, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.border, flexDirection: "column", alignItems: "stretch", gap: space.sm }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Icon name="contrast" size={22} color={t.text} />
        <Text style={[styles.itemLabel, { color: t.text }]}>Apariencia</Text>
      </View>
      <View style={[styles.segment, { backgroundColor: t.background }]} accessibilityRole="radiogroup" accessibilityLabel="Apariencia">
        {APPEARANCE.map((o) => {
          const selected = o.value === current;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => setAppearance(o.value)}
              style={[styles.segmentItem, selected && { backgroundColor: t.primary }]}
            >
              <Text style={[styles.segmentLabel, { color: selected ? t.primaryText : t.text }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function PrivacyItem({ last }: { last?: boolean }) {
  if (!privacyPolicyUrl) return null;
  return <Item icon="shield" label="Política de privacidad" onPress={() => void WebBrowser.openBrowserAsync(privacyPolicyUrl!)} last={last ?? false} />;
}

function Group({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <View style={[styles.group, { backgroundColor: t.surface }]}>{children}</View>;
}

function Item({ icon, label, detail, onPress, last }: { icon: IconName; label: string; detail?: string | undefined; onPress: () => void; last?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}: ${detail}` : label}
      onPress={onPress}
      style={({ pressed }) => [styles.item, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.border }, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon name={icon} size={22} color={t.text} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.itemLabel, { color: t.text }]}>{label}</Text>
        {detail && (
          <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
            {detail}
          </Text>
        )}
      </View>
      <Icon name="chevronRight" size={18} color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: space.lg, gap: space.lg },
  who: { flexDirection: "row", alignItems: "center", gap: space.md, marginBottom: space.sm },
  avatar: { width: 56, height: 56, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: font.display, fontSize: 24, fontWeight: "800" },
  name: { fontFamily: font.display, fontSize: 24, fontWeight: "800", letterSpacing: -0.4 },
  group: { borderRadius: radius.md, paddingHorizontal: space.lg },
  item: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  itemLabel: { fontSize: 16, fontWeight: "600" },
  segment: { flexDirection: "row", borderRadius: radius.pill, padding: 3 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  segmentLabel: { fontSize: 14, fontWeight: "700" },
});
