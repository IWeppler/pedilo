import { ApiError, unwrap } from "@pedilo/api-client";
import { formatARS } from "@pedilo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text } from "@/components/text";
import { Icon } from "@/components/icon";
import { ContactVoyya } from "@/components/contact-voyya";
import { Badge, Button, Card, Loading } from "@/components/ui";
import { api, type Courier, type Offer, useMe, useMyDeliveries, useOffers } from "@/lib/api";
import { useOfferPush } from "@/lib/push";
import { track } from "@/lib/analytics-client";
import { usePullToRefresh } from "@/lib/refresh";
import { font, radius, space, useTheme } from "@/lib/theme";

/** Tiempo para arrepentirse de «No me interesa»: recién después se le avisa a la API. */
const UNDO_MS = 5_000;

/**
 * Bandeja de ofertas (SPEC §9.2). Sin la dirección exacta: se ve recién al aceptar. Aceptar
 * necesita conexión: nunca se acepta «offline» (SPEC §9.3).
 */
export default function OffersScreen() {
  const t = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const available = me.data?.available ?? false;
  const offers = useOffers(available);
  const { refetch } = offers;
  const pull = usePullToRefresh(refetch);
  const push = useOfferPush();
  const [message, setMessage] = useState<string | null>(null);
  // El aviso se va solo a los 8 s; también se cierra tocándolo.
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), 8000);
    return () => clearTimeout(id);
  }, [message]);

  const toggle = useMutation({
    mutationFn: (next: boolean) => unwrap(api.PATCH("/v1/courier/me", { body: { available: next } })),
    onSuccess: (data) => {
      track("courier_availability_changed", { available: data.available });
      // El PATCH no trae los equipos: se conservan los que ya estaban.
      queryClient.setQueryData<Courier | null>(["courier", "me"], (old) => (old ? { ...old, ...data } : old));
      void queryClient.invalidateQueries({ queryKey: ["courier", "offers"] });
    },
    // Si la API respondió, su mensaje dice qué pasó; si no llegó a responder, es la conexión.
    onError: (err) =>
      setMessage(
        err instanceof ApiError
          ? `No se pudo cambiar tu disponibilidad: ${err.message}`
          : "No se pudo cambiar tu disponibilidad: no hay conexión con Voyya. Probá de nuevo.",
      ),
  });

  const accept = useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/v1/courier/offers/{deliveryId}/accept", { params: { path: { deliveryId: id } } })),
    onSuccess: async (_data, id) => {
      track("courier_offer_accepted", { delivery_id: id });
      setMessage(null);
      await queryClient.invalidateQueries({ queryKey: ["courier"] });
      router.navigate("/active");
    },
    onError: async (err, id) => {
      // La aceptación pudo haber llegado aunque se cortara la respuesta: manda lo que dice el servidor.
      const mine = await unwrap(api.GET("/v1/courier/deliveries", { params: { query: { scope: "active" } } })).catch(() => []);
      if (mine.some((d) => d.id === id)) {
        await queryClient.invalidateQueries({ queryKey: ["courier"] });
        router.navigate("/active");
        return;
      }
      const reason = err instanceof ApiError ? (err.details as { reason?: string } | undefined)?.reason : undefined;
      setMessage(
        reason === "OFFER_TAKEN"
          ? "Otro repartidor la aceptó primero."
          : reason === "OFFER_EXPIRED"
            ? "La oferta venció."
            : reason === "OFFER_RESERVED"
              ? "Por ahora la oferta es para los repartidores del comercio. Si nadie la toma, te aparece."
            : err instanceof ApiError
              ? err.message
              : "Sin conexión: para aceptar una oferta necesitás señal.",
      );
      void queryClient.invalidateQueries({ queryKey: ["courier", "offers"] });
    },
  });

  /** Descartadas que todavía pueden venir en la lista. */
  const [hidden, setHidden] = useState<string[]>([]);
  const [undoable, setUndoable] = useState(false);
  const decline = useMutation({
    mutationFn: (id: string) => unwrap(api.POST("/v1/courier/offers/{deliveryId}/decline", { params: { path: { deliveryId: id } } })),
    onSuccess: async (_data, id) => {
      track("courier_offer_declined", { delivery_id: id });
      await queryClient.invalidateQueries({ queryKey: ["courier", "offers"] });
    },
    onError: () => setMessage("No pudimos descartar la oferta: revisá tu conexión y probá de nuevo."),
    // Con la lista nueva ya no viene; si falló, o el comercio la vuelve a ofrecer, se ve otra vez.
    onSettled: (_data, _err, id) => setHidden((ids) => ids.filter((x) => x !== id)),
  });
  const { mutate: declineNow } = decline;
  /** La que espera el «Deshacer»: se manda al pasar el tiempo, al descartar otra o al salir de la app. */
  const waiting = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const takeWaiting = useCallback(() => {
    const w = waiting.current;
    if (w) clearTimeout(w.timer);
    waiting.current = null;
    setUndoable(false);
    return w?.id ?? null;
  }, []);
  const sendDecline = useCallback(() => {
    const id = takeWaiting();
    if (id) declineNow(id);
  }, [declineNow, takeWaiting]);
  const startDecline = (id: string) => {
    sendDecline();
    setHidden((ids) => [...ids, id]);
    setUndoable(true);
    waiting.current = { id, timer: setTimeout(sendDecline, UNDO_MS) };
  };
  const undoDecline = () => {
    const id = takeWaiting();
    setHidden((ids) => ids.filter((x) => x !== id));
  };
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") sendDecline();
    });
    return () => sub.remove();
  }, [sendDecline]);

  if (me.isPending) return <Loading />;
  if (me.data?.status === "SUSPENDED") return <Suspended reason={me.data.statusReason} />;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: t.background }}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: t.text }]}>Ofertas</Text>
        <View style={[styles.availability, { backgroundColor: available ? t.successBg : t.surface }]}>
          <Text style={{ color: available ? t.success : t.muted, fontWeight: "700" }}>{available ? "Disponible" : "No disponible"}</Text>
          <Switch
            value={available}
            onValueChange={(v) => toggle.mutate(v)}
            disabled={toggle.isPending}
            accessibilityLabel="Disponible para recibir ofertas"
            trackColor={{ true: t.success, false: t.border }}
          />
        </View>
      </View>
      {message && (
        <Pressable
          onPress={() => setMessage(null)}
          accessibilityRole="button"
          accessibilityHint="Cierra el aviso"
          style={[styles.notice, { backgroundColor: t.dangerBg }]}
          accessibilityLiveRegion="polite"
        >
          <Icon name="warning" size={18} color={t.danger} />
          <Text style={{ color: t.danger, fontWeight: "600", flex: 1 }}>{message}</Text>
          <Icon name="close" size={18} color={t.danger} />
        </Pressable>
      )}

      {available && push.status === "denied" && (
        <Pressable
          onPress={push.askAgain}
          accessibilityRole="button"
          style={[styles.notice, { backgroundColor: t.surface }]}
          accessibilityLiveRegion="polite"
        >
          <Icon name="bell" size={18} color={t.text} />
          <Text style={{ color: t.text, flex: 1 }}>
            Con las notificaciones apagadas solo ves ofertas con la app abierta. <Text style={{ fontWeight: "700", textDecorationLine: "underline" }}>Activarlas</Text>
          </Text>
        </Pressable>
      )}

      {!available ? (
        <View style={styles.empty}>
          <Text style={{ color: t.muted, textAlign: "center" }}>Activá «Disponible» para empezar a recibir ofertas de tu ciudad.</Text>
        </View>
      ) : (
        <FlatList
          data={(offers.data ?? []).filter((o) => !hidden.includes(o.id))}
          keyExtractor={(o) => o.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.primary} />}
          ListEmptyComponent={
            <Text style={{ color: t.muted, textAlign: "center", marginTop: space.xl }}>
              {offers.isPending ? "Buscando ofertas…" : offers.isError ? "Sin conexión. Reintentamos solos." : "No hay ofertas ahora. Se actualiza sola."}
            </Text>
          }
          renderItem={({ item }) => (
            <OfferCard
              offer={item}
              accepting={accept.isPending && accept.variables === item.id}
              busy={accept.isPending}
              onAccept={() => accept.mutate(item.id)}
              onDecline={() => startDecline(item.id)}
            />
          )}
        />
      )}

      {undoable && (
        <View style={[styles.undo, { backgroundColor: t.primary }]} accessibilityLiveRegion="polite">
          <Text style={{ color: t.primaryText, fontSize: 15, flex: 1 }}>Descartaste la oferta.</Text>
          <Pressable onPress={undoDecline} accessibilityRole="button" style={({ pressed }) => [styles.undoButton, { opacity: pressed ? 0.6 : 1 }]}>
            <Text style={{ color: t.primaryText, fontSize: 16, fontWeight: "800", textDecorationLine: "underline" }}>Deshacer</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

/**
 * Suspendido (ADR 0084): no recibe ofertas, pero sigue entrando para terminar lo que lleva y ver sus
 * cuentas. Si le levantan la suspensión, esta pantalla cambia sola.
 */
function Suspended({ reason }: { reason: string | null }) {
  const t = useTheme();
  const router = useRouter();
  const count = useMyDeliveries("active").data?.length ?? 0;
  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: t.background }}>
      <ScrollView contentContainerStyle={styles.suspended}>
        <View style={[styles.suspendedIcon, { backgroundColor: t.dangerBg }]}>
          <Icon name="warning" size={30} color={t.danger} />
        </View>
        <View style={{ gap: space.sm }}>
          <Text style={[styles.suspendedTitle, { color: t.text }]} accessibilityRole="header">
            Tu cuenta está suspendida
          </Text>
          {reason && <Text style={[styles.lede, { color: t.text }]}>Motivo: {reason}</Text>}
          <Text style={[styles.lede, { color: t.muted }]}>
            Por ahora no recibís ofertas. Si creés que es un error o ya lo resolviste, escribinos.
          </Text>
        </View>
        {count > 0 && (
          <View style={{ gap: space.sm }}>
            <Text style={[styles.lede, { color: t.text }]}>
              {count === 1 ? "Tenés un envío en curso: terminalo como siempre." : `Tenés ${count} envíos en curso: terminalos como siempre.`}
            </Text>
            <Button label={count === 1 ? "Ver mi envío" : "Ver mis envíos"} onPress={() => router.navigate("/active")} />
          </View>
        )}
        <ContactVoyya subject="Mi cuenta de repartidor está suspendida" variant={count > 0 ? "outline" : "primary"} />
      </ScrollView>
    </SafeAreaView>
  );
}

/** Minutos que le quedan a la oferta, recalculados cada 15 s: en la moto se lee mejor que una hora. */
function useMinutesLeft(iso: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 60_000));
}

function OfferCard({
  offer: o,
  accepting,
  busy,
  onAccept,
  onDecline,
}: {
  offer: Offer;
  /** Se está aceptando esta. */
  accepting: boolean;
  /** Se está aceptando esta u otra. */
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const t = useTheme();
  const left = useMinutesLeft(o.expiresAt);
  return (
    <Card>
      {/* Sos del equipo del comercio (ADR 0052): la ves antes que el resto. */}
      {o.priority && <Badge label="Para vos primero" tone="success" />}
      <View style={styles.row}>
        <View>
          <Text style={[styles.fee, { color: t.text }]}>{formatARS(o.courierFeeMinor + o.tipMinor)}</Text>
          {o.tipMinor > 0 && <Text style={{ color: t.muted, fontSize: 12 }}>incluye {formatARS(o.tipMinor)} de propina</Text>}
        </View>
        <Text style={{ color: left <= 2 ? t.danger : t.muted, fontWeight: left <= 2 ? "700" : "400" }}>
          {left > 0 ? `Vence en ${left} min` : "Venciendo"}
        </Text>
      </View>
      <Line icon="store" text={`${o.pickupName} · ${o.pickupAddress}`} />
      <Line icon="location" text={`Lleva a ${o.dropoffArea}`} />
      <Line icon="orders" text={o.packageDescription} />
      {/* Si todavía se prepara, el repartidor sabe que puede tener que esperar en el local. */}
      <Line
        icon={o.pickupReady ? "check" : "clock"}
        text={o.pickupReady ? "Ya está listo para retirar" : "Se está preparando"}
        color={o.pickupReady ? t.success : undefined}
      />
      {o.cashToCollectMinor > 0 && (
        <View style={[styles.cash, { backgroundColor: t.successBg }]}>
          <Icon name="cash" size={18} color={t.success} />
          <Text style={{ color: t.success, fontWeight: "700", flex: 1 }}>Cobrás {formatARS(o.cashToCollectMinor)} en efectivo</Text>
        </View>
      )}
      <Text style={{ color: t.muted, fontSize: 12 }}>La dirección exacta se ve al aceptar.</Text>
      <View style={styles.actions}>
        <Pressable
          onPress={onDecline}
          disabled={busy}
          accessibilityRole="button"
          style={({ pressed }) => [styles.secondary, { borderColor: t.border, opacity: busy ? 0.5 : pressed ? 0.8 : 1 }]}
        >
          <Text style={{ color: t.text, fontWeight: "700" }}>No me interesa</Text>
        </Pressable>
        <Pressable
          onPress={onAccept}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ busy: accepting, disabled: busy }}
          style={({ pressed }) => [styles.primary, { backgroundColor: t.primary, opacity: accepting ? 1 : busy ? 0.4 : pressed ? 0.85 : 1 }]}
        >
          {accepting && <ActivityIndicator size="small" color={t.primaryText} />}
          <Text style={{ color: t.primaryText, fontWeight: "800", fontSize: 16 }}>{accepting ? "Aceptando…" : "Aceptar"}</Text>
        </Pressable>
      </View>
    </Card>
  );
}

function Line({ icon, text, color }: { icon: "store" | "location" | "orders" | "cash" | "check" | "clock"; text: string; color?: string }) {
  const t = useTheme();
  return (
    <View style={styles.line}>
      <Icon name={icon} size={18} color={color ?? t.muted} />
      <Text style={{ color: color ?? t.text, flex: 1, fontWeight: color ? "600" : "400" }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  suspended: { flexGrow: 1, justifyContent: "center", gap: space.xl, padding: space.xl },
  suspendedIcon: { width: 56, height: 56, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  suspendedTitle: { fontFamily: font.display, fontSize: 32, lineHeight: 36, fontWeight: "800", letterSpacing: -0.7 },
  lede: { fontSize: 17, lineHeight: 24 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingVertical: space.md },
  title: { fontFamily: font.display, fontSize: 28, fontWeight: "800", letterSpacing: -0.4 },
  availability: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.pill, paddingLeft: space.md, paddingRight: 4 },
  notice: { flexDirection: "row", gap: space.sm, alignItems: "center", marginHorizontal: space.lg, borderRadius: radius.md, padding: space.md },
  empty: { flex: 1, justifyContent: "center", padding: space.xl },
  list: { padding: space.lg, gap: space.md },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  fee: { fontFamily: font.display, fontSize: 28, fontWeight: "800", fontVariant: ["tabular-nums"] },
  line: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  cash: { flexDirection: "row", gap: space.sm, alignItems: "center", borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  actions: { flexDirection: "row", gap: space.md, marginTop: space.sm },
  secondary: { flex: 1, borderWidth: 1.5, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingVertical: 14 },
  undo: { flexDirection: "row", alignItems: "center", gap: space.md, marginHorizontal: space.lg, marginBottom: space.md, borderRadius: radius.md, paddingLeft: space.lg, paddingRight: space.sm },
  undoButton: { minHeight: 52, justifyContent: "center", paddingHorizontal: space.md },
  primary: { flexDirection: "row", gap: space.sm, flex: 1.4, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingVertical: 14 },
});
