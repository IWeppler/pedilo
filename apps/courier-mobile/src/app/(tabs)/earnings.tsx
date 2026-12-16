import { formatARS } from "@pedilo/domain";
import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon } from "@/components/icon";
import { PickupRating } from "@/components/pickup-rating";
import { Text } from "@/components/text";
import { type Balance, type Delivery, type Earnings, useBalances, useEarnings, useMyDeliveries } from "@/lib/api";
import { usePullToRefresh } from "@/lib/refresh";
import { font, radius, space, useTheme } from "@/lib/theme";

const dateFormat = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const when = (iso: string) => dateFormat.format(new Date(iso));
const money = (minor: number) => formatARS(minor).replace(/\$ /g, "$ ");
/** Cuántos envíos se ven antes de «Ver más». */
const FIRST_DELIVERIES = 8;

/**
 * La plata del repartidor (ADR 0084): lo que generó, la cuenta con cada comercio y sus envíos. Voyya
 * no le paga: cobra de cada comercio, así que «generaste» nunca se muestra como «cobraste».
 */
export default function EarningsScreen() {
  const t = useTheme();
  const earnings = useEarnings();
  const balances = useBalances();
  const done = useMyDeliveries("done");
  const refetchEarnings = earnings.refetch;
  const refetchBalances = balances.refetch;
  const refetchDone = done.refetch;
  const pull = usePullToRefresh(
    useCallback(() => Promise.all([refetchEarnings(), refetchBalances(), refetchDone()]), [refetchBalances, refetchDone, refetchEarnings]),
  );
  const [showAll, setShowAll] = useState(false);
  const deliveries = done.data ?? [];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: t.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.primary} />}
        >
          {earnings.data ? (
            <Generated earnings={earnings.data} />
          ) : (
            <Problem loading={earnings.isPending} text="No pudimos cargar lo que generaste." onRetry={() => void refetchEarnings()} />
          )}

          <View>
            <Text style={[styles.section, { color: t.text }]} accessibilityRole="header">
              Cuentas con comercios
            </Text>
            <Text style={[styles.small, { color: t.muted, paddingBottom: space.sm }]}>
              Cobrás directo de cada comercio. Los pagos y el efectivo que rendís los registra el comercio.
            </Text>
            {balances.data ? (
              balances.data.length === 0 ? (
                <Text style={[styles.body, { color: t.muted }]}>Aparecen cuando hacés tu primer envío.</Text>
              ) : (
                balances.data.map((b) => <Account key={b.merchant.id} balance={b} />)
              )
            ) : (
              <Problem loading={balances.isPending} text="No pudimos cargar tus cuentas." onRetry={() => void refetchBalances()} />
            )}
          </View>

          <View>
            <Text style={[styles.section, { color: t.text, paddingBottom: space.sm }]} accessibilityRole="header">
              Últimos envíos
            </Text>
            {done.data ? (
              deliveries.length === 0 ? (
                <Text style={[styles.body, { color: t.muted }]}>Todavía no hiciste envíos.</Text>
              ) : (
                (showAll ? deliveries : deliveries.slice(0, FIRST_DELIVERIES)).map((d) => <Finished key={d.id} delivery={d} />)
              )
            ) : (
              <Problem loading={done.isPending} text="No pudimos cargar tus envíos." onRetry={() => void refetchDone()} />
            )}
            {!showAll && deliveries.length > FIRST_DELIVERIES && <TextButton label={`Ver ${deliveries.length - FIRST_DELIVERIES} más`} onPress={() => setShowAll(true)} />}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type Period = Earnings["today"];
const counts = (p: Period) => {
  if (p.delivered + p.failed === 0) return "Sin envíos";
  const delivered = p.delivered === 1 ? "1 envío entregado" : `${p.delivered} envíos entregados`;
  return p.failed > 0 ? `${delivered}, ${p.failed} sin entregar` : delivered;
};

function Generated({ earnings: e }: { earnings: Earnings }) {
  const t = useTheme();
  return (
    <View style={{ gap: space.lg }}>
      <View>
        <Text style={[styles.lead, { color: t.muted }]} accessibilityRole="header">
          Esta semana generaste
        </Text>
        <Text style={[styles.amount, { color: t.text }]} adjustsFontSizeToFit numberOfLines={1}>
          {money(e.thisWeek.earnedMinor)}
        </Text>
        <Text style={[styles.body, { color: t.text }]}>
          {counts(e.thisWeek)}
          {e.thisWeek.tipsMinor > 0 ? `. Incluye ${money(e.thisWeek.tipsMinor)} de propina` : ""}
        </Text>
      </View>
      <View>
        {(
          [
            ["Hoy", e.today],
            ["Semana pasada", e.lastWeek],
            ["Este mes", e.thisMonth],
          ] as const
        ).map(([label, p]) => (
          <View key={label} style={[styles.row, { borderColor: t.border }]} accessible>
            <View style={{ flex: 1 }}>
              <Text style={[styles.body, { color: t.text, fontWeight: "700" }]}>{label}</Text>
              <Text style={[styles.small, { color: t.muted }]}>{counts(p)}</Text>
            </View>
            <Text style={[styles.rowAmount, { color: t.text }]}>{money(p.earnedMinor)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Saldo con un comercio. Deber efectivo cobrado es lo normal del trabajo, no un error: no va en rojo. */
function Account({ balance: b }: { balance: Balance }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ borderTopWidth: 1, borderColor: t.border }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? "Oculta los movimientos" : "Muestra los movimientos"}
        style={({ pressed }) => [styles.account, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.body, { color: t.text, fontWeight: "700" }]}>{b.merchant.name}</Text>
          <Text style={[styles.small, { color: b.balanceMinor > 0 ? t.success : t.muted }]}>
            {b.balanceMinor > 0 ? "Te debe" : b.balanceMinor < 0 ? "Le tenés que rendir" : "Están al día"}
          </Text>
        </View>
        {b.balanceMinor !== 0 && <Text style={[styles.rowAmount, { color: b.balanceMinor > 0 ? t.success : t.text }]}>{money(Math.abs(b.balanceMinor))}</Text>}
        <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
          <Icon name="chevronDown" size={22} color={t.muted} />
        </View>
      </Pressable>
      {open && (
        <View style={[styles.entries, { backgroundColor: t.surface }]}>
          {b.entries.map((e) => (
            <View key={e.id} style={styles.entry} accessible>
              <View style={{ flex: 1 }}>
                <Text style={[styles.entryText, { color: t.text }]}>{e.description}</Text>
                <Text style={[styles.small, { color: t.muted }]}>{when(e.createdAt)}</Text>
              </View>
              <Text style={[styles.entryText, { color: t.text, fontWeight: "700", fontVariant: ["tabular-nums"] }]}>
                {e.amountMinor > 0 ? "+" : "−"}
                {money(Math.abs(e.amountMinor))}
              </Text>
            </View>
          ))}
          <Text style={[styles.small, { color: t.muted }]}>Suma lo que el comercio te debe y resta el efectivo que cobraste.</Text>
        </View>
      )}
    </View>
  );
}

function Finished({ delivery: d }: { delivery: Delivery }) {
  const t = useTheme();
  const delivered = d.status === "DELIVERED";
  return (
    <View style={[styles.finished, { borderColor: t.border }]}>
      <View style={{ flexDirection: "row", gap: space.md }}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.body, { color: t.text, fontWeight: "700" }]}>{d.pickup.name}</Text>
          <Text style={[styles.small, { color: t.muted }]}>
            {d.reference}, {when(d.deliveredAt ?? d.updatedAt)}
          </Text>
        </View>
        <Text style={delivered ? [styles.rowAmount, { color: t.text }] : [styles.body, { color: t.muted }]}>
          {delivered ? money(d.courierFeeMinor + d.tipMinor) : "Sin entregar"}
        </Text>
      </View>
      {/* Una API anterior a las calificaciones (ADR 0045) no manda el campo. */}
      {d.pickupRating && (d.pickupRating.stars !== null || d.pickupRating.ratableUntil !== null) && (
        <PickupRating deliveryId={d.id} merchantName={d.pickup.name} given={d.pickupRating.stars} />
      )}
    </View>
  );
}

function Problem({ loading, text, onRetry }: { loading: boolean; text: string; onRetry: () => void }) {
  const t = useTheme();
  if (loading) return <Text style={[styles.body, { color: t.muted }]}>Cargando…</Text>;
  return (
    <View accessibilityLiveRegion="polite">
      <Text style={[styles.body, { color: t.danger }]}>{text} Revisá tu conexión.</Text>
      <TextButton label="Reintentar" onPress={onRetry} />
    </View>
  );
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.textButton, { opacity: pressed ? 0.6 : 1 }]}>
      <Text style={[styles.body, { color: t.text, fontWeight: "700", textDecorationLine: "underline" }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: 32 },
  lead: { fontSize: 18, lineHeight: 24, fontWeight: "600" },
  amount: { fontFamily: font.display, fontSize: 48, lineHeight: 56, fontWeight: "800", letterSpacing: -1, fontVariant: ["tabular-nums"] },
  section: { fontFamily: font.display, fontSize: 22, lineHeight: 28, fontWeight: "800" },
  body: { fontSize: 17, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, borderTopWidth: 1, paddingVertical: space.md },
  rowAmount: { fontFamily: font.display, fontSize: 19, lineHeight: 24, fontWeight: "800", fontVariant: ["tabular-nums"] },
  account: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 64, paddingVertical: space.md },
  entries: { borderRadius: radius.md, padding: space.md, gap: space.md, marginBottom: space.md },
  entry: { flexDirection: "row", gap: space.md },
  entryText: { fontSize: 15, lineHeight: 20 },
  finished: { borderTopWidth: 1, paddingVertical: space.md, gap: space.xs },
  textButton: { minHeight: 48, justifyContent: "center", alignSelf: "flex-start" },
});
