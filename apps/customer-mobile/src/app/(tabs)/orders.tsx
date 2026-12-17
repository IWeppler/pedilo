import {
  COMPLETED_ORDER_STATUSES,
  CUSTOMER_ORDER_STATUS_LABELS,
  formatARSWhole,
  isOrderFinal,
  ORDER_OUTCOME_LABELS,
} from "@pedilo/domain";
import { useRouter } from "expo-router";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon } from "@/components/icon";
import { SignInPrompt } from "@/components/sign-in-prompt";
import { Text } from "@/components/text";
import { Badge, Centered } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { useAccountOrders } from "@/lib/api";
import { type SavedOrder, useMyOrders } from "@/lib/my-orders";
import { font, radius, space, useTheme } from "@/lib/theme";

const dateFormat = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" });

type AccountOrder = NonNullable<ReturnType<typeof useAccountOrders>["data"]>[number];

/**
 * Pedidos de la cuenta, también los hechos desde otros celulares (ADR 0026): cómo está o cómo
 * terminó cada uno, qué se pidió, cuánto fue y si ya se calificó. Sin conexión se ve lo guardado.
 */
export default function MyOrdersScreen() {
  const t = useTheme();
  const router = useRouter();
  const { orders } = useMyOrders();
  const { registered, checking } = useAccount();
  const account = useAccountOrders(registered);
  const details = new Map((account.data ?? []).map((o) => [o.id, o]));

  // Sin cuenta no hay pedidos (ADR 0072): la cuenta se pide al confirmar el primero.
  if (!registered && !checking) {
    return (
      <SafeAreaView edges={["top"]} style={[styles.screen, { backgroundColor: t.background }]}>
        <Text style={[styles.title, { color: t.text }]}>Mis pedidos</Text>
        <SignInPrompt
          icon="orders"
          reason="orders"
          title="Tus pedidos, en un solo lugar"
          lede="Ingresá para seguir los que están en camino y repetir los que ya hiciste, también desde otro celular."
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["top"]} style={[styles.screen, { backgroundColor: t.background }]}>
      <Text style={[styles.title, { color: t.text }]}>Mis pedidos</Text>
      <FlatList
        data={orders}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ gap: space.sm, flexGrow: 1, paddingBottom: space.lg }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={account.isRefetching} onRefresh={() => void account.refetch()} tintColor={t.primary} />}
        ListEmptyComponent={
          <Centered>
            <Text style={{ color: t.muted, textAlign: "center" }}>
              Todavía no hiciste pedidos.
            </Text>
          </Centered>
        }
        renderItem={({ item }) => (
          <OrderCard saved={item} order={details.get(item.id)} onPress={() => router.push({ pathname: "/order/[id]", params: { id: item.id } })} />
        )}
      />
    </SafeAreaView>
  );
}

function OrderCard({ saved, order, onPress }: { saved: SavedOrder; order: AccountOrder | undefined; onPress: () => void }) {
  const t = useTheme();
  const completed = order !== undefined && COMPLETED_ORDER_STATUSES.includes(order.status);
  const ended = order?.outcome ? ORDER_OUTCOME_LABELS[order.outcome] : null;
  const tone = !order ? "neutral" : completed ? "success" : isOrderFinal(order.status) ? "neutral" : "accent";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, { backgroundColor: t.surface, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={styles.row}>
        <Text style={[styles.name, { color: t.text }]} numberOfLines={1}>
          {saved.merchantName}
        </Text>
        {order && <Text style={[styles.total, { color: t.text }]}>{formatARSWhole(order.totalMinor)}</Text>}
      </View>
      {order && (
        <Text style={{ color: t.text, fontSize: 15 }} numberOfLines={1}>
          {order.itemsSummary}
        </Text>
      )}
      <Text style={{ color: t.muted, fontSize: 14 }}>
        {saved.code} · {dateFormat.format(new Date(saved.createdAt))}
      </Text>
      {order && (
        <View style={styles.status}>
          <Badge label={ended ?? CUSTOMER_ORDER_STATUS_LABELS[order.status]} tone={tone} onSurface />
        </View>
      )}
      {order?.outcomeReason && (
        <Text style={{ color: t.muted, fontSize: 14 }} numberOfLines={2}>
          «{order.outcomeReason}»
        </Text>
      )}
      {completed && <Ratings order={order} />}
    </Pressable>
  );
}

/** Lo que calificó o lo que todavía puede calificar: el comercio y, si lo llevó uno de Voyya, el repartidor. */
function Ratings({ order }: { order: AccountOrder }) {
  const t = useTheme();
  const parts = [
    { label: "Comercio", stars: order.rating, pending: order.ratableUntil !== null },
    { label: "Envío", stars: order.courierRating, pending: order.courierRatableUntil !== null },
  ].filter((p) => p.stars !== null || p.pending);
  if (parts.length === 0) return null;
  return (
    <View style={styles.ratings}>
      {parts.map((p) => (
        <View key={p.label} style={styles.rating} accessible accessibilityLabel={p.stars === null ? `${p.label}: sin calificar` : `${p.label}: ${p.stars} de 5`}>
          <Text style={{ color: t.muted, fontSize: 14 }}>{p.label}</Text>
          {p.stars === null ? (
            <Text style={{ color: t.accent, fontSize: 14, fontWeight: "700" }}>Sin calificar</Text>
          ) : (
            <>
              <Icon name="star" size={15} color={t.accent} />
              <Text style={{ color: t.text, fontSize: 14, fontWeight: "700" }}>{p.stars}</Text>
            </>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  title: { fontFamily: font.display, fontSize: 26, fontWeight: "800" },
  card: { borderRadius: radius.md, padding: space.lg, gap: 4 },
  row: { flexDirection: "row", alignItems: "baseline", gap: space.md },
  name: { flex: 1, fontWeight: "700", fontSize: 16 },
  total: { fontFamily: font.display, fontWeight: "700", fontSize: 16 },
  status: { flexDirection: "row", marginTop: space.xs },
  ratings: { flexDirection: "row", flexWrap: "wrap", gap: space.lg, marginTop: space.xs },
  rating: { flexDirection: "row", alignItems: "center", gap: 4 },
});
