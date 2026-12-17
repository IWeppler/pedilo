import { formatARS, VEHICLE_LABELS } from "@pedilo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Redirect, Tabs, usePathname, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text } from "@/components/text";
import { ContactVoyya } from "@/components/contact-voyya";
import { Icon } from "@/components/icon";
import { ErrorState, Loading } from "@/components/ui";
import { type Courier, currentToken, setLiveConnected, useCities, useMe, useMyDeliveries } from "@/lib/api";
import { API_URL } from "@/lib/config";
import { useLiveChannel } from "@/lib/live";
import { useAuth } from "@/lib/auth";
import { LocationSharingProvider } from "@/lib/location";
import { OfferPushProvider, openedFromNotification } from "@/lib/push";
import { font, radius, space, useTheme } from "@/lib/theme";

/**
 * Canal en vivo (SSE, ADR 0059): ofertas, cambios de tus envíos y mensajes de clientes llegan sin
 * esperar la próxima consulta, que queda de respaldo.
 */
function LiveUpdates() {
  const queryClient = useQueryClient();
  const connected = useLiveChannel(
    `${API_URL}/v1/courier/live`,
    async (): Promise<Record<string, string>> => {
      const token = await currentToken();
      return token ? { authorization: `Bearer ${token}` } : {};
    },
    (name, data) => {
      if (name === "offers") void queryClient.invalidateQueries({ queryKey: ["courier", "offers"] });
      if (name === "deliveries" || name === "chat") void queryClient.invalidateQueries({ queryKey: ["courier", "deliveries"] });
      const deliveryId = (data as { deliveryId?: string }).deliveryId;
      if (name === "chat" && deliveryId) void queryClient.invalidateQueries({ queryKey: ["courier", "chat", deliveryId] });
    },
  );
  // Al conectarse o cortarse se pide todo de nuevo: cubre lo que pasó en el medio y ajusta cada cuánto se consulta.
  useEffect(() => {
    setLiveConnected(connected);
    void queryClient.invalidateQueries({ queryKey: ["courier", "offers"] });
    void queryClient.invalidateQueries({ queryKey: ["courier", "deliveries"] });
  }, [connected, queryClient]);
  // Al volver de Google Maps o de una llamada, los datos se piden ya, sin esperar la próxima consulta.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void queryClient.invalidateQueries({ queryKey: ["courier", "me"] });
      void queryClient.invalidateQueries({ queryKey: ["courier", "offers"] });
      void queryClient.invalidateQueries({ queryKey: ["courier", "deliveries"] });
    });
    return () => sub.remove();
  }, [queryClient]);
  return null;
}

/** Más tarde que esto, la persona ya puede estar mirando las ofertas: no se le cambia la pantalla. */
const OPEN_ACTIVE_WITHIN_MS = 3_000;

/** Con un envío en curso, la app abre en «En curso» (ADR 0083). Solo al abrir, y no si vino de un aviso. */
function OpenOnActive({ count }: { count: number | undefined }) {
  const router = useRouter();
  const pathname = usePathname();
  const [openedAt] = useState(() => Date.now());
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current || count === undefined) return;
    decided.current = true;
    if (count > 0 && pathname === "/" && Date.now() - openedAt < OPEN_ACTIVE_WITHIN_MS && !openedFromNotification()) router.navigate("/active");
  }, [count, openedAt, pathname, router]);
  return null;
}

/**
 * Pestañas: Ofertas, En curso, Ganancias y Perfil. Antes de mostrarlas: sin perfil → registro; perfil
 * sin aprobar → «Recibimos tus datos» (no puede ver ofertas hasta que Voyya lo habilite). Un
 * suspendido sí entra: tiene que poder terminar sus envíos, ver sus cuentas y escribirnos (ADR 0084).
 */
export default function TabsLayout() {
  const t = useTheme();
  const me = useMe();
  const worked = me.data?.status === "APPROVED" || me.data?.status === "SUSPENDED";
  const active = useMyDeliveries("active", worked);

  if (me.isPending) return <Loading />;
  // Con el perfil guardado se sigue aunque no haya señal.
  if (me.data === undefined) return <ErrorState message="No pudimos conectar con Voyya. Revisá tu conexión." onRetry={() => void me.refetch()} />;
  if (me.data === null) return <Redirect href="/register" />;
  if (!worked) return <NotApproved courier={me.data} />;

  const activeCount = active.data?.length ?? 0;
  return (
    <LocationSharingProvider active={activeCount > 0}>
    <OfferPushProvider>
    <LiveUpdates />
    <OpenOnActive count={active.data?.length} />
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: t.primary,
        tabBarInactiveTintColor: t.muted,
        tabBarStyle: { backgroundColor: t.card, borderTopColor: t.border },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        sceneStyle: { backgroundColor: t.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Ofertas", tabBarIcon: ({ color }) => <Icon name="bell" color={color} /> }} />
      <Tabs.Screen
        name="active"
        options={{
          title: "En curso",
          tabBarIcon: ({ color }) => <Icon name="delivery" color={color} />,
          tabBarBadge: activeCount > 0 ? activeCount : undefined,
          tabBarBadgeStyle: { backgroundColor: t.accent, color: t.accentText, fontSize: 11 },
        }}
      />
      <Tabs.Screen name="earnings" options={{ title: "Ganancias", tabBarIcon: ({ color }) => <Icon name="cash" color={color} /> }} />
      <Tabs.Screen name="profile" options={{ title: "Perfil", tabBarIcon: ({ color }) => <Icon name="person" color={color} /> }} />
    </Tabs>
    </OfferPushProvider>
    </LocationSharingProvider>
  );
}

/**
 * Perfil sin habilitar. Recién enviado (o en revisión) muestra lo que se mandó y se actualiza
 * solo cada 30 s (`useMe`): cuando Voyya lo aprueba, aparecen las pestañas.
 */
function NotApproved({ courier }: { courier: Courier }) {
  const t = useTheme();
  const router = useRouter();
  const { signOut, email } = useAuth();
  const cities = useCities();
  const pending = courier.status === "PENDING_REVIEW";
  const cityName = cities.data?.find((c) => c.id === courier.cityId)?.name;
  const rows: [string, string][] = [
    ["Nombre", courier.displayName],
    ["Celular", courier.phone],
    ["Vehículo", VEHICLE_LABELS[courier.vehicle]],
    ...(cityName ? ([["Ciudad", cityName]] as [string, string][]) : []),
    ["Pago mínimo", courier.minFeeMinor > 0 ? formatARS(courier.minFeeMinor) : "Sin mínimo"],
  ];

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: t.background }}>
      <ScrollView contentContainerStyle={styles.screen}>
        <View style={[styles.icon, { backgroundColor: pending ? t.successBg : t.dangerBg }]}>
          <Icon name={pending ? "check" : "warning"} size={30} color={pending ? t.success : t.danger} />
        </View>
        <View style={{ gap: space.sm }}>
          <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
            {pending ? "Recibimos tus datos" : "No pudimos aprobar tu registro"}
          </Text>
          <Text style={[styles.lede, { color: t.muted }]} accessibilityLiveRegion="polite">
            {pending
              ? "Voyya los revisa y te habilita para recibir ofertas. No tenés que hacer nada más: cuando te aprueben, esta pantalla cambia sola."
              : `${courier.statusReason ? `Motivo: ${courier.statusReason.replace(/\.$/, "")}. ` : ""}Si querés corregir algún dato o tenés dudas, escribinos.`}
          </Text>
        </View>

        {pending && (
          <View style={[styles.summary, { backgroundColor: t.surface }]}>
            {rows.map(([label, value], i) => (
              <View key={label} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}>
                <Text style={[styles.rowLabel, { color: t.muted }]}>{label}</Text>
                <Text style={[styles.rowValue, { color: t.text }]} selectable>
                  {value}
                </Text>
              </View>
            ))}
          </View>
        )}

        <ContactVoyya subject={pending ? "Mi registro de repartidor" : "Mi registro de repartidor no fue aprobado"} variant={pending ? "outline" : "primary"} />

        <View>
          <Pressable onPress={() => void signOut()} accessibilityRole="button" style={styles.signOut}>
            <Text style={[styles.signOutText, { color: t.muted }]}>{email ? `Salir de ${email}` : "Salir"}</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/delete-account")} accessibilityRole="button" style={styles.signOut}>
            <Text style={[styles.signOutText, { color: t.muted }]}>Eliminar mi cuenta</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flexGrow: 1, justifyContent: "center", gap: 28, padding: space.xl },
  icon: { width: 56, height: 56, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font.display, fontSize: 32, lineHeight: 36, fontWeight: "800", letterSpacing: -0.7 },
  lede: { fontSize: 16, lineHeight: 23, maxWidth: 360 },
  summary: { borderRadius: radius.md, paddingHorizontal: space.lg },
  row: { flexDirection: "row", justifyContent: "space-between", gap: space.lg, paddingVertical: 14 },
  rowLabel: { fontSize: 15 },
  rowValue: { fontSize: 15, fontWeight: "600", flexShrink: 1, textAlign: "right" },
  signOut: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  signOutText: { fontSize: 15, fontWeight: "600", textDecorationLine: "underline" },
});
