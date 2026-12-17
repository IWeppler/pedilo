import { ApiError, type Order, unwrap } from "@pedilo/api-client";
import {
  CUSTOMER_ORDER_STATUS_LABELS,
  CUSTOMER_TRACKING_STATUSES,
  customerCanCancel,
  type DeliveryStatus,
  formatARSWhole,
  isOrderFinal,
  VEHICLE_LABELS,
  type Vehicle,
} from "@pedilo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { Text } from "@/components/text";
import { Icon, type IconName } from "@/components/icon";
import { ClaimSection } from "@/components/claim-section";
import { LeakCheckCard } from "@/components/leak-check-card";
import { OrderCelebration } from "@/components/order-celebration";
import { RatingCard } from "@/components/rating-card";
import { TransferReceipt } from "@/components/transfer-receipt";
import { OrderMap } from "@/components/order-map";
import { TrackingSheet } from "@/components/tracking-sheet";
import { describeSlot } from "@/components/slot-picker";
import { Badge, Button, ErrorState, Loading } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, useAccountOrders, useOrder } from "@/lib/api";
import { API_URL } from "@/lib/config";
import { useReorder } from "@/lib/reorder";
import { googleMapsUrl, locationAgeLabel } from "@/lib/courier-location";
import { useLiveChannel } from "@/lib/live";
import { openCardPayment } from "@/lib/card-payment";
import { useMyOrders } from "@/lib/my-orders";
import { registerOrderForPush } from "@/lib/push";
import { font, radius, space, type Theme, useTheme } from "@/lib/theme";

type Status = Order["status"];

/** Todas las sucursales están hoy en Argentina; el pedido no trae la zona horaria. */
const ORDER_TIMEZONE = "America/Argentina/Buenos_Aires";

// Barra de progreso (ADR 0057): cuatro pasos con ícono. Sin un paso «Aceptado»: el cliente ve el
// pedido confirmado desde que llega al comercio (ADR 0008).
const PROGRESS: Record<"PICKUP" | "DELIVERY", { icon: IconName; label: string }[]> = {
  DELIVERY: [
    { icon: "check", label: "Confirmado" },
    { icon: "food", label: "En preparación" },
    { icon: "delivery", label: "En camino" },
    { icon: "home", label: "Entregado" },
  ],
  PICKUP: [
    { icon: "check", label: "Confirmado" },
    { icon: "food", label: "En preparación" },
    { icon: "pickup", label: "Listo para retirar" },
    { icon: "check", label: "Retirado" },
  ],
};
const PROGRESS_STEP: Partial<Record<Status, number>> = {
  PLACED: 0,
  ACCEPTED: 0,
  PREPARING: 1,
  READY: 1,
  READY_FOR_PICKUP: 2,
  PICKED_UP_BY_COURIER: 2,
  PICKED_UP: 3,
  DELIVERED: 3,
};
const FAILED: Status[] = ["REJECTED", "CANCELLED", "EXPIRED", "DELIVERY_FAILED"];
const COMPLETED: Status[] = ["PICKED_UP", "DELIVERED"];

/** Lo que tarda en abrirse la celebración: recién después se arma el seguimiento (el mapa pesa) debajo. */
const CELEBRATION_OPENING_MS = 1_100;

/**
 * Pedido recién hecho: la celebración es lo primero que se ve y tapa la carga del seguimiento, que
 * se arma debajo. Con tarjeta, la celebración aparece cuando el pago se aprueba.
 */
export default function OrderScreen() {
  const t = useTheme();
  const { id, celebrate } = useLocalSearchParams<{ id: string; celebrate?: string }>();
  const merchantName = useMyOrders().orders.find((o) => o.id === id)?.merchantName;
  const [justPlaced] = useState(() => celebrate === "1" && !celebrated.has(id));
  const [celebrating, setCelebrating] = useState(justPlaced);
  const [showOrder, setShowOrder] = useState(!justPlaced);
  const [loaded, setLoaded] = useState(false);
  const onLoaded = useCallback(() => setLoaded(true), []);
  const onPaid = useCallback(() => {
    if (celebrated.has(id)) return;
    celebrated.add(id);
    setCelebrating(true);
  }, [id]);

  useEffect(() => {
    if (!justPlaced) return;
    celebrated.add(id);
    const timer = setTimeout(() => setShowOrder(true), CELEBRATION_OPENING_MS);
    return () => clearTimeout(timer);
  }, [justPlaced, id]);

  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      {showOrder && <OrderTracking onLoaded={onLoaded} onPaid={onPaid} />}
      {celebrating && (
        <OrderCelebration merchantName={merchantName} instant={justPlaced} ready={loaded} onDone={() => setCelebrating(false)} />
      )}
    </View>
  );
}

/** Seguimiento de un pedido hecho desde este teléfono (se actualiza solo cada 10 s). */
function OrderTracking({ onLoaded, onPaid }: { onLoaded: () => void; onPaid: () => void }) {
  const t = useTheme();
  const router = useRouter();
  const { id, rate } = useLocalSearchParams<{ id: string; rate?: string }>();
  const { tokenFor } = useMyOrders();
  // Calificación (ADR 0031): si ya calificó o hasta cuándo puede, sale de «Mis pedidos».
  const { registered } = useAccount();
  const mine = useAccountOrders(registered).data?.find((o) => o.id === id);
  const token = tokenFor(id);
  const queryClient = useQueryClient();
  // En vivo (ADR 0059): estado, hora, repartidor, su ubicación y mensajes nuevos llegan solos.
  const live = useLiveChannel(
    token ? `${API_URL}/v1/public/orders/${id}/live` : null,
    () => ({ "x-order-token": token! }),
    (name) => {
      void queryClient.invalidateQueries({ queryKey: ["order", id] });
      if (name === "chat") void queryClient.invalidateQueries({ queryKey: ["chat", id] });
    },
  );
  const order = useOrder(id, token, live);
  // Avisos de este pedido al celular (reclamos, ADR 0020). En Expo Go no hace nada.
  useEffect(() => {
    if (token) void registerOrderForPush(id, token);
  }, [id, token]);
  usePaidNow(order.data?.status, onPaid);
  const settled = !token || !order.isPending;
  useEffect(() => {
    if (settled) onLoaded();
  }, [settled, onLoaded]);
  const { repeatOrder, reorderingId, canReorder } = useReorder();
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Cancelar pide un segundo toque para confirmar (no se usan diálogos del sistema).
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const insets = useSafeAreaInsets();

  const cancel = useMutation({
    mutationFn: () =>
      unwrap(
        api.POST("/v1/public/orders/{orderId}/cancel", {
          params: { path: { orderId: id }, header: { "x-order-token": token! } },
          body: {},
        }),
      ),
    onSuccess: (updated) => {
      setConfirmingCancel(false);
      // Sobre lo que ya se ve: si a la respuesta le faltara algo, la pantalla sigue en pie.
      queryClient.setQueryData<Order>(["order", id], (current) => (current ? { ...current, ...updated } : undefined));
      void queryClient.invalidateQueries({ queryKey: ["order", id] });
      void queryClient.invalidateQueries({ queryKey: ["customer", "orders"] });
    },
    onError: (err) => setCancelError(err instanceof ApiError ? err.message : "No pudimos cancelar. Probá de nuevo."),
  });

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

  if (!token) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.background }}>
        <ErrorState message="No encontramos este pedido en este teléfono." onRetry={() => router.replace("/")} />
      </SafeAreaView>
    );
  }
  if (order.isPending) return <Loading />;
  if (order.isError) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.background }}>
        <ErrorState message="No pudimos cargar el pedido. Revisá tu conexión." onRetry={() => order.refetch()} />
      </SafeAreaView>
    );
  }

  const o = order.data;
  const failed = FAILED.includes(o.status);
  const completed = COMPLETED.includes(o.status);
  const final = isOrderFinal(o.status);
  const courier = o.tracking?.courier ?? null;
  const courierLocation = o.tracking?.courierLocation ?? null;

  // Mapa arriba (ADR 0057): el local, la casa y el repartidor. En web o sin ubicaciones, sin mapa.
  const mapStore = o.branchLocation;
  const mapHome = o.fulfillmentType === "DELIVERY" ? (o.delivery?.location ?? null) : null;
  const showMap = Platform.OS !== "web" && !failed && (mapStore !== null || mapHome !== null);

  // Retiro listo: la franja es «ya»; se dice en el mensaje, no como horario.
  const eta = o.eta && o.eta.from !== o.eta.to ? o.eta : null;
  const doneAt = completed ? [...o.events].reverse().find((e) => e.toStatus === o.status)?.createdAt : undefined;
  const message = statusMessage(o);

  // Qué está pasando, cuándo llega y en qué paso va: arriba de la hoja, lo que queda a la vista al bajarla.
  const headerBlock = (
    <View style={styles.header}>
      <Text style={[styles.overline, { color: t.muted }]} numberOfLines={1}>
        {o.merchant.name} · Pedido {o.code}
      </Text>
      <Text
        style={[styles.headline, { color: failed ? t.danger : t.text }]}
        accessibilityRole="header"
        accessibilityLiveRegion="polite"
      >
        {headline(o)}
      </Text>
      {eta && (
        <View style={styles.etaRow}>
          <Badge label={eta.late ? "Con demora" : "A tiempo"} tone={eta.late ? "accent" : "success"} />
          <Text style={[styles.etaText, { color: t.text }]}>
            {o.fulfillmentType === "PICKUP" ? "Para retirar" : "Llega"} {timeOf(eta.from)} – {timeOf(eta.to)}
          </Text>
        </View>
      )}
      {doneAt && (
        <Text style={[styles.etaText, { color: t.text }]}>
          {o.status === "DELIVERED" ? "Llegó" : "Lo retiraste"} a las {timeOf(doneAt)}
        </Text>
      )}
      {!failed && o.status !== "PENDING_PAYMENT" && <Progress o={o} t={t} />}
      {message && <Text style={[styles.message, { color: t.muted }]}>{message}</Text>}
      {!final && <Text style={[styles.autoRefresh, { color: t.muted }]}>Se actualiza solo · deslizá para refrescar</Text>}
    </View>
  );

  const bodyBlock = (
    <>
      {/* Pago con tarjeta pendiente (ADR 0021): el comercio lo recibe cuando se aprueba. */}
      {o.status === "PENDING_PAYMENT" && (
        <Button
          label="Pagar con tarjeta"
          onPress={() => openCardPayment(router, o.id, token)}
        />
      )}

      {/* Repartidor de Voyya y PIN de entrega (ADR 0016). Su teléfono nunca se muestra. */}
      {o.tracking && (o.tracking.pin || courier) && (
        <Card t={t} padded>
          {courier && (
            <View style={styles.rowStart}>
              <View style={[styles.infoIcon, { backgroundColor: t.background }]}>
                <Icon name="person" size={22} color={t.text} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.infoTitle, { color: t.text }]}>{courier.name}</Text>
                <Text style={[styles.meta, { color: t.muted }]}>
                  {[
                    courier.rating ? `★ ${courier.rating.average.toLocaleString("es-AR", { minimumFractionDigits: 1 })}` : null,
                    courier.deliveries > 0 ? `${courier.deliveries} ${courier.deliveries === 1 ? "entrega" : "entregas"}` : "Nuevo en Voyya",
                    VEHICLE_LABELS[courier.vehicle as Vehicle],
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
            </View>
          )}
          {courier && courierLocation && Platform.OS === "web" && (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(googleMapsUrl(courierLocation))}>
              <Text style={[styles.infoTitle, { color: t.primary }]}>Ver dónde está {courier.name} en el mapa</Text>
            </Pressable>
          )}
          {courier && courierLocation && Platform.OS !== "web" && (
            <Text style={[styles.meta, { color: t.muted }]}>Ubicación en el mapa {locationAgeLabel(courierLocation.recordedAt)}</Text>
          )}
          {courier && !courierLocation && CUSTOMER_TRACKING_STATUSES.includes(o.tracking.status as DeliveryStatus) && (
            <Text style={[styles.meta, { color: t.muted }]}>Ya está en camino. Cuando tengamos su ubicación la vas a ver en el mapa.</Text>
          )}
          {o.chat.courier?.open && (
            <ChatLink
              t={t}
              label={`Escribile a ${o.chat.courier.name}`}
              unread={o.chat.courier.unread}
              onPress={() => router.push({ pathname: "/chat/[orderId]", params: { orderId: o.id, thread: "COURIER" } })}
            />
          )}
          {o.tracking.pin && (
            <View style={{ gap: 4 }}>
              <Text style={[styles.meta, { color: t.muted }]}>PIN de entrega: dáselo al repartidor cuando te entregue el pedido.</Text>
              <Text selectable style={[styles.pin, { color: t.text }]} accessibilityLabel={`PIN de entrega ${o.tracking.pin.split("").join(" ")}`}>
                {o.tracking.pin}
              </Text>
            </View>
          )}
        </Card>
      )}

      {/* Entrega */}
      <Card t={t}>
        <View style={styles.infoRow}>
          <View style={[styles.infoIcon, { backgroundColor: t.background }]}>
            <Icon name={o.fulfillmentType === "PICKUP" ? "pickup" : "delivery"} size={20} color={t.text} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.infoTitle, { color: t.text }]}>{o.fulfillmentType === "PICKUP" ? "Retiro en el local" : "Envío a domicilio"}</Text>
            <Text style={[styles.meta, { color: t.muted }]}>
              {o.delivery ? `${o.delivery.addressLine}${o.delivery.addressNotes ? ` (${o.delivery.addressNotes})` : ""}` : o.branch.address}
            </Text>
            {o.recipient && (
              <Text style={[styles.meta, { color: t.muted }]}>Recibe {o.recipient.name} · {o.recipient.phone}</Text>
            )}
          </View>
          <Badge label={o.paymentMethod === "TRANSFER" ? "Transferencia" : "Efectivo"} />
        </View>
        {o.scheduledFor && (
          <View style={[styles.infoRow, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}>
            <View style={[styles.infoIcon, { backgroundColor: t.background }]}>
              <Icon name="calendar" size={20} color={t.text} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.infoTitle, { color: t.text }]}>Programado</Text>
              <Text style={[styles.meta, { color: t.muted }]}>
                {describeSlot(o.scheduledFor, ORDER_TIMEZONE)} · franja de 30 min
              </Text>
            </View>
          </View>
        )}
      </Card>

      {/* Transferencia */}
      {o.transfer && !(failed && o.paymentStatus !== "APPROVED") && (
        <>
          <Text style={[styles.section, { color: t.text }]}>Transferencia</Text>
          <Card t={t} padded>
            {o.paymentStatus === "APPROVED" ? (
              <View style={styles.rowStart}>
                <Icon name="check" size={20} color={t.success} />
                <Text style={[styles.infoTitle, { color: t.success, flex: 1 }]}>El comercio confirmó que le llegó tu transferencia.</Text>
              </View>
            ) : (
              <>
                <Text style={[styles.meta, { color: t.muted }]}>
                  Transferí {formatARSWhole(o.totalMinor)} a esta cuenta. Mantené apretado un dato para copiarlo. El comercio
                  confirma cuando le llega.
                </Text>
                <TransferRow t={t} label="Titular" value={o.transfer.holder} />
                {o.transfer.alias && <TransferRow t={t} label="Alias" value={o.transfer.alias} />}
                {o.transfer.cbu && <TransferRow t={t} label="CBU / CVU" value={o.transfer.cbu} />}
                <TransferRow t={t} label="Monto" value={formatARSWhole(o.totalMinor)} />
                <TransferReceipt order={o} token={token} t={t} />
              </>
            )}
          </Card>
        </>
      )}

      {/* Chat con el comercio (ADR 0058): sin teléfonos de por medio */}
      {o.chat.merchant && (o.chat.merchant.open || o.chat.merchant.unread > 0) && (
        <ChatLink
          t={t}
          label={`Escribile a ${o.merchant.name}`}
          unread={o.chat.merchant.unread}
          onPress={() => router.push({ pathname: "/chat/[orderId]", params: { orderId: o.id, thread: "MERCHANT" } })}
        />
      )}

      {/* Detalle: cerrado, para que no compita con el seguimiento */}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: detailOpen }}
        onPress={() => setDetailOpen((v) => !v)}
        style={[styles.detailToggle, { backgroundColor: t.surface }]}
      >
        <Text style={[styles.infoTitle, { color: t.text, flex: 1 }]}>
          Detalle del pedido · {o.items.reduce((n, i) => n + i.quantity, 0)} {o.items.reduce((n, i) => n + i.quantity, 0) === 1 ? "producto" : "productos"}
        </Text>
        <Text style={[styles.infoTitle, { color: t.text }]}>{formatARSWhole(o.totalMinor)}</Text>
        <View style={{ transform: [{ rotate: detailOpen ? "180deg" : "0deg" }] }}>
          <Icon name="chevronDown" size={18} color={t.muted} />
        </View>
      </Pressable>
      {detailOpen && (
      <Card t={t} padded>
        {o.items.map((item) => (
          <View key={item.id} style={styles.item}>
            <View style={[styles.qtyPill, { backgroundColor: t.background }]}>
              <Text style={[styles.qtyText, { color: t.text }]}>{item.quantity}×</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.itemName, { color: t.text }]}>
                {item.productName}
                {item.variantName ? ` (${item.variantName})` : ""}
              </Text>
              {item.comboItems.length > 0 && (
                <Text style={[styles.meta, { color: t.muted }]}>
                  Trae: {item.comboItems.map((c) => `${c.quantity > 1 ? `${c.quantity}× ` : ""}${c.name}`).join(", ")}
                </Text>
              )}
              {item.options.length > 0 && <Text style={[styles.meta, { color: t.muted }]}>{item.options.map((op) => op.name).join(", ")}</Text>}
            </View>
            <Text style={[styles.itemPrice, { color: t.text }]}>{formatARSWhole(item.totalMinor)}</Text>
          </View>
        ))}
        <View style={[styles.divider, { backgroundColor: t.border }]} />
        {o.discountMinor > 0 && !o.promotion?.freeDelivery && (
          <View style={styles.rowBetween}>
            <Text style={[styles.meta, { color: t.success, fontSize: 15, fontWeight: "600" }]}>
              {o.promotion?.code ? `Cupón ${o.promotion.code}` : (o.promotion?.title ?? "Descuento")}
            </Text>
            <Text style={{ color: t.success, fontSize: 15, fontWeight: "600" }}>−{formatARSWhole(o.discountMinor)}</Text>
          </View>
        )}
        {o.deliveryFeeMinor > 0 && (
          <View style={styles.rowBetween}>
            <Text style={[styles.meta, { color: t.muted, fontSize: 15 }]}>Envío</Text>
            {o.promotion?.freeDelivery ? (
              // Envío gratis del comercio: el costo tachado y «Gratis».
              <Text style={{ fontSize: 15 }}>
                <Text style={{ color: t.muted, textDecorationLine: "line-through" }}>{formatARSWhole(o.deliveryFeeMinor)}</Text>
                <Text style={{ color: t.success, fontWeight: "600" }}> Gratis</Text>
              </Text>
            ) : (
              <Text style={{ color: t.text, fontSize: 15 }}>{formatARSWhole(o.deliveryFeeMinor)}</Text>
            )}
          </View>
        )}
        {o.platformDiscountMinor > 0 && (
          <View style={styles.rowBetween}>
            <Text style={[styles.meta, { color: t.success, fontSize: 15, fontWeight: "600" }]}>
              {o.platformPromotion?.code ? `Cupón ${o.platformPromotion.code}` : `${o.platformPromotion?.title ?? "Promo"} (Voyya)`}
            </Text>
            <Text style={{ color: t.success, fontSize: 15, fontWeight: "600" }}>−{formatARSWhole(o.platformDiscountMinor)}</Text>
          </View>
        )}
        {o.serviceFeeMinor > 0 && (
          <View style={styles.rowBetween}>
            <Text style={[styles.meta, { color: t.muted, fontSize: 15 }]}>Tarifa de servicio</Text>
            <Text style={{ color: t.text, fontSize: 15 }}>{formatARSWhole(o.serviceFeeMinor)}</Text>
          </View>
        )}
        <View style={styles.rowBetween}>
          <Text style={[styles.total, { color: t.text }]}>Total</Text>
          <Text style={[styles.total, { color: t.text }]}>{formatARSWhole(o.totalMinor)}</Text>
        </View>
      </Card>
      )}

      {/* Acciones */}
      {customerCanCancel(o.status) &&
        (confirmingCancel ? (
          <View style={[styles.confirmBox, { backgroundColor: t.dangerBg }]}>
            <Text style={[styles.confirmText, { color: t.danger }]}>¿Seguro que querés cancelar el pedido?</Text>
            <View style={styles.confirmActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setConfirmingCancel(false)}
                disabled={cancel.isPending}
                style={[styles.confirmButton, { backgroundColor: t.card }]}
              >
                <Text style={[styles.confirmButtonText, { color: t.text }]}>No, seguir</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setCancelError(null);
                  cancel.mutate();
                }}
                disabled={cancel.isPending}
                style={[styles.confirmButton, { backgroundColor: t.danger, opacity: cancel.isPending ? 0.6 : 1 }]}
              >
                <Text style={[styles.confirmButtonText, { color: t.primaryText }]}>{cancel.isPending ? "Cancelando…" : "Sí, cancelar"}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setConfirmingCancel(true)} style={styles.cancelLink} hitSlop={8}>
            <Text style={[styles.cancelLinkText, { color: t.danger }]}>Cancelar pedido</Text>
          </Pressable>
        ))}
      {cancelError && <Text style={{ color: t.danger, textAlign: "center" }}>{cancelError}</Text>}
      {mine && (mine.rating !== null || mine.ratableUntil !== null) && (
        <RatingCard orderId={o.id} merchantName={o.merchant.name} rated={mine.rating} initialStars={rate ? Number(rate) : undefined} />
      )}
      {mine && o.tracking?.courier && (mine.courierRating !== null || mine.courierRatableUntil !== null) && (
        <RatingCard orderId={o.id} merchantName={o.merchant.name} courierName={o.tracking.courier.name} rated={mine.courierRating} />
      )}
      {o.leakCheck && (
        <LeakCheckCard
          orderId={o.id}
          token={token}
          merchantName={o.merchant.name}
          answer={o.leakCheck.answer}
          askable={o.leakCheck.askableUntil !== null && new Date(o.leakCheck.askableUntil) > new Date()}
        />
      )}
      <ClaimSection orderId={o.id} token={token} orderStatus={o.status} />
      {final && (
        <Button
          label={reorderingId ? "Armando tu carrito…" : "Volver a pedir lo mismo"}
          onPress={() => repeatOrder({ id: o.id, merchantSlug: o.merchant.slug, trackingToken: token })}
          disabled={!canReorder}
          style={{ marginTop: space.sm }}
        />
      )}
    </>
  );

  const refresh = <RefreshControl refreshing={order.isRefetching} onRefresh={() => void order.refetch()} tintColor={t.primary} />;

  return (
    // Calificar o reclamar: el teclado no tapa el campo. Con el mapa no hay campos y la hoja maneja su alto.
    <KeyboardAvoidingView style={[styles.screen, { backgroundColor: t.background }]} behavior="padding" enabled={!showMap}>
      {showMap ? (
        <TrackingSheet
          renderMap={(bottomInset) => (
            <>
              <OrderMap store={mapStore} home={mapHome} courier={courierLocation} courierName={courier?.name ?? null} bottomInset={bottomInset} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Volver"
                onPress={back}
                hitSlop={8}
                style={[styles.backButton, styles.floatingBack, { top: insets.top + space.sm, backgroundColor: t.card }]}
              >
                <Icon name="back" size={20} color={t.text} />
              </Pressable>
            </>
          )}
          header={headerBlock}
        >
          <ScrollView
            contentContainerStyle={[styles.content, { paddingTop: 0, paddingBottom: insets.bottom + space.xl }]}
            refreshControl={refresh}
          >
            {bodyBlock}
          </ScrollView>
        </TrackingSheet>
      ) : (
        <>
          <View style={[styles.topBar, { paddingTop: insets.top + space.sm }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Volver"
              onPress={back}
              hitSlop={8}
              style={[styles.backButton, { backgroundColor: t.surface }]}
            >
              <Icon name="back" size={20} color={t.text} />
            </Pressable>
            <Text style={[styles.topTitle, { color: t.text }]}>Pedido {o.code}</Text>
            <View style={styles.backButton} />
          </View>
          <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xl }]} refreshControl={refresh}>
            {headerBlock}
            {bodyBlock}
          </ScrollView>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

/** Pedidos ya celebrados en esta sesión: volver a la pantalla no repite la celebración. */
const celebrated = new Set<string>();

/** Avisa cuando el pago con tarjeta se aprueba mientras se mira el pedido. */
function usePaidNow(status: Status | undefined, onPaid: () => void) {
  const previous = useRef<Status | undefined>(undefined);
  useEffect(() => {
    const was = previous.current;
    previous.current = status;
    if (status && was === "PENDING_PAYMENT" && status !== "PENDING_PAYMENT" && !FAILED.includes(status)) onPaid();
  }, [status, onPaid]);
}

function TransferRow({ t, label, value }: { t: Theme; label: string; value: string }) {
  return (
    <View style={styles.rowBetween}>
      <Text style={[styles.meta, { color: t.muted }]}>{label}</Text>
      <Text selectable style={[styles.infoTitle, { color: t.text, flexShrink: 1, textAlign: "right" }]}>
        {value}
      </Text>
    </View>
  );
}

/** «21:05» en la hora de las sucursales. */
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: ORDER_TIMEZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

/** Qué está pasando, en palabras del cliente; con repartidor de Voyya, según su etapa. */
function headline(o: Order): string {
  const courier = o.tracking?.courier?.name;
  const delivery = o.tracking?.status as DeliveryStatus | undefined;
  switch (o.status) {
    case "PENDING_PAYMENT":
      return "Falta el pago";
    case "PLACED":
    case "ACCEPTED":
      return o.scheduledFor ? "Pedido programado" : "Pedido confirmado";
    case "PREPARING":
      return "Están preparando tu pedido";
    case "READY":
      if (courier && delivery === "ARRIVING_PICKUP") return `${courier} está llegando al local`;
      if (courier) return `${courier} va a buscar tu pedido`;
      if (delivery === "OFFERED" || delivery === "OFFER_EXPIRED" || delivery === "DELIVERY_NEEDED") return "Listo, buscando repartidor";
      return "Tu pedido está listo";
    case "READY_FOR_PICKUP":
      return "Listo para retirar";
    case "PICKED_UP_BY_COURIER":
      if (courier && delivery === "ARRIVING_DROPOFF") return `${courier} está llegando`;
      return courier ? `${courier} va hacia vos` : "Tu pedido va en camino";
    case "DELIVERED":
      return "¡Llegó tu pedido!";
    case "PICKED_UP":
      return "Retiraste tu pedido";
    default:
      return CUSTOMER_ORDER_STATUS_LABELS[o.status];
  }
}

/** Barra de 4 pasos: los hechos llenos y, en el tramo que sigue, un segmento que avanza («en eso»). */
function Progress({ o, t }: { o: Order; t: Theme }) {
  const steps = PROGRESS[o.fulfillmentType];
  const current = PROGRESS_STEP[o.status] ?? 0;
  const done = COMPLETED.includes(o.status);
  return (
    <View
      style={styles.progress}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Paso ${current + 1} de ${steps.length}: ${steps[current]!.label}`}
    >
      {steps.map((step, i) => {
        const reached = i <= current;
        return (
          <View key={i} style={[styles.progressStep, i === steps.length - 1 && { flex: 0 }]}>
            <View style={[styles.progressDot, { backgroundColor: reached ? t.primary : t.surface }]}>
              <Icon name={step.icon} size={16} color={reached ? t.primaryText : t.muted} />
            </View>
            {i < steps.length - 1 && (
              <ProgressSegment state={i < current ? "done" : i === current && !done ? "active" : "todo"} t={t} />
            )}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Un tramo de la barra. Hecho: se llena con una transición (al pasar de paso se ve avanzar). En
 * curso: un segmento corto lo recorre de izquierda a derecha sin parar. Con «reducir movimiento»,
 * el tramo en curso queda fijo a la mitad.
 */
function ProgressSegment({ state, t }: { state: "done" | "active" | "todo"; t: Theme }) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const fill = useSharedValue(state === "done" ? 1 : 0);
  const sweep = useSharedValue(0);

  useEffect(() => {
    fill.value = withTiming(state === "done" ? 1 : 0, { duration: reduced ? 0 : 600, easing: Easing.out(Easing.cubic) });
  }, [state, reduced, fill]);
  useEffect(() => {
    if (state !== "active" || reduced) {
      cancelAnimation(sweep);
      sweep.value = 0;
      return;
    }
    sweep.value = 0;
    sweep.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.quad) }), -1, false);
  }, [state, reduced, sweep]);

  const fillStyle = useAnimatedStyle(() => ({ width: fill.value * width }));
  // El segmento mide un 35 % del tramo y entra y sale por los bordes.
  const sweepStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -0.35 * width + sweep.value * 1.35 * width }] }));

  return (
    <View style={[styles.progressBar, { backgroundColor: t.surface }]} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View style={[styles.progressFill, { backgroundColor: t.primary }, fillStyle]} />
      {state === "active" &&
        (reduced ? (
          <View style={[styles.progressFill, { width: "50%", backgroundColor: t.primary }]} />
        ) : (
          <Animated.View style={[styles.progressFill, { width: width * 0.35, backgroundColor: t.primary }, sweepStyle]} />
        ))}
    </View>
  );
}

/** Acceso a una conversación del pedido, con los mensajes sin leer. */
function ChatLink({ t, label, unread, onPress }: { t: Theme; label: string; unread: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread > 0 ? `${label}. ${unread} ${unread === 1 ? "mensaje nuevo" : "mensajes nuevos"}` : label}
      onPress={onPress}
      style={({ pressed }) => [styles.chatLink, { backgroundColor: t.surface, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
    >
      <Icon name="chat" size={20} color={t.text} />
      <Text style={[styles.infoTitle, { color: t.text, flex: 1 }]} numberOfLines={1}>
        {label}
      </Text>
      {unread > 0 && (
        <View style={[styles.unread, { backgroundColor: t.accent }]}>
          <Text style={[styles.unreadText, { color: t.accentText }]}>{unread > 9 ? "9+" : unread}</Text>
        </View>
      )}
      <Icon name="chevronRight" size={18} color={t.muted} />
    </Pressable>
  );
}

/** Texto de ayuda según el estado. */
function statusMessage(o: Order): string | null {
  if (FAILED.includes(o.status)) return o.statusReason ? `Motivo: ${o.statusReason}` : null;
  switch (o.status) {
    case "PENDING_PAYMENT":
      return `Falta pagar con tarjeta. ${o.merchant.name} recibe el pedido cuando se aprueba el pago (tenés 30 minutos).`;
    case "PLACED":
    case "ACCEPTED":
      return o.scheduledFor
        ? `Pedido programado para ${describeSlot(o.scheduledFor, ORDER_TIMEZONE)}. ${o.merchant.name} ya lo tiene.`
        : `${o.merchant.name} ya tiene tu pedido.`;
    case "PREPARING":
      return "Están preparando tu pedido.";
    case "READY_FOR_PICKUP":
      return `Ya podés pasar a buscarlo por ${o.branch.address}.`;
    case "PICKED_UP_BY_COURIER":
      return "Tu pedido va en camino.";
    case "PICKED_UP":
    case "DELIVERED":
      return "¡Que lo disfrutes!";
    default:
      return null;
  }
}

function Card({ t, padded, children }: { t: Theme; padded?: boolean; children: ReactNode }) {
  return <View style={[styles.card, padded && styles.cardPadded, { backgroundColor: t.surface }]}>{children}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: space.lg, paddingTop: space.sm, gap: space.md, paddingBottom: space.xl },

  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingBottom: space.sm },
  floatingBack: { position: "absolute", left: space.lg, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  header: { gap: space.sm },
  overline: { fontSize: 13, fontWeight: "600" },
  headline: { fontFamily: font.display, fontSize: 26, fontWeight: "800", letterSpacing: -0.4 },
  etaRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  etaText: { fontSize: 16, fontWeight: "700", fontVariant: ["tabular-nums"] },
  message: { fontSize: 15 },
  progress: { flexDirection: "row", alignItems: "center", marginVertical: space.xs },
  progressStep: { flex: 1, flexDirection: "row", alignItems: "center" },
  progressDot: { width: 32, height: 32, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  progressBar: { flex: 1, height: 4, borderRadius: 2, marginHorizontal: 4, overflow: "hidden" },
  progressFill: { position: "absolute", top: 0, bottom: 0, left: 0, borderRadius: 2 },
  chatLink: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.lg, padding: space.md },
  unread: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" },
  unreadText: { /* color: accentText, legible sobre el coral en claro y en oscuro */ fontSize: 12, fontWeight: "800", fontVariant: ["tabular-nums"] },
  detailToggle: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.lg, padding: space.md },
  backButton: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  topTitle: { fontFamily: font.display, fontSize: 18, fontWeight: "700" },

  autoRefresh: { fontSize: 12, textAlign: "center", marginTop: -space.xs },

  card: { borderRadius: radius.lg, paddingHorizontal: space.md },
  cardPadded: { paddingVertical: space.md, gap: space.md },


  infoRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  infoIcon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  infoTitle: { fontSize: 15, fontWeight: "700" },
  meta: { fontSize: 13 },

  section: { fontFamily: font.display, fontSize: 18, fontWeight: "700", marginTop: space.sm },
  item: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  qtyPill: { borderRadius: radius.sm, paddingHorizontal: space.sm, paddingVertical: 3, minWidth: 36, alignItems: "center" },
  qtyText: { fontFamily: font.display, fontSize: 13, fontWeight: "700" },
  itemName: { fontSize: 15, fontWeight: "600" },
  itemPrice: { fontSize: 15 },
  divider: { height: StyleSheet.hairlineWidth },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  rowStart: { flexDirection: "row", alignItems: "center", gap: space.sm },
  pin: { fontFamily: font.display, fontSize: 36, fontWeight: "800", letterSpacing: 14, fontVariant: ["tabular-nums"] },
  total: { fontFamily: font.display, fontSize: 18, fontWeight: "700" },

  cancelLink: { alignSelf: "center", paddingVertical: space.sm },
  cancelLinkText: { fontSize: 15, fontWeight: "700" },
  confirmBox: { borderRadius: radius.lg, padding: space.md, gap: space.md },
  confirmText: { fontSize: 15, fontWeight: "700", textAlign: "center" },
  confirmActions: { flexDirection: "row", gap: space.sm },
  confirmButton: { flex: 1, borderRadius: radius.pill, paddingVertical: 12, alignItems: "center" },
  confirmButtonText: { fontSize: 15, fontWeight: "700" },
});
