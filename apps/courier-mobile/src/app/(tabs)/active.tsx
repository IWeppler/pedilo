import {
  type CourierDeliveryAction,
  courierDeliveryActions,
  DELIVERY_STATUS_LABELS,
  type DeliveryStatus,
  directionsUrl,
  formatARS,
  projectedStatus,
  splitDeliveryNotes,
  type Vehicle,
} from "@pedilo/domain";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text, TextInput } from "@/components/text";
import { Icon, type IconName } from "@/components/icon";
import { Badge, Card } from "@/components/ui";
import { type Delivery, useMe, useMyDeliveries } from "@/lib/api";
import { backgroundSupported, useLocationSharing } from "@/lib/location";
import { type PendingAction, useOutbox } from "@/lib/outbox";
import { font, radius, space, useTheme } from "@/lib/theme";

const timeFormat = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Repartos asignados: retiro, entrega y acciones. Las acciones van por la cola (funcionan sin señal). */
export default function ActiveScreen() {
  const t = useTheme();
  const active = useMyDeliveries("active");
  const { pending, rejected, dismissRejected, flush } = useOutbox();
  const list = active.data ?? [];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: t.background }}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={active.isRefetching}
            onRefresh={() => {
              void flush();
              void active.refetch();
            }}
            tintColor={t.primary}
          />
        }
      >
        <Text style={[styles.title, { color: t.text }]}>En curso</Text>

        {active.isError && list.length > 0 && (
          <View style={[styles.notice, { backgroundColor: t.surface }]} accessibilityLiveRegion="polite">
            <Icon name="sync" size={18} color={t.text} />
            <Text style={{ color: t.text, flex: 1 }}>
              Sin conexión. Ves lo último que recibimos, a las {timeFormat.format(new Date(active.dataUpdatedAt))}. Podés seguir marcando tus envíos.
            </Text>
          </View>
        )}

        {list.length > 0 && <LocationNotice />}

        {pending.length > 0 && (
          <View style={[styles.notice, { backgroundColor: t.primarySoft }]} accessibilityLiveRegion="polite">
            <Icon name="sync" size={18} color={t.primary} />
            <Text style={{ color: t.text, flex: 1 }}>
              {pending.length === 1 ? "1 cambio pendiente de enviar" : `${pending.length} cambios pendientes de enviar`}. Se mandan solos cuando vuelva la señal.
            </Text>
          </View>
        )}
        {/* Si el envío sigue en la lista, el aviso va en su tarjeta, al lado de los botones. */}
        {rejected && !list.some((d) => d.id === rejected.action.deliveryId) && (
          <Pressable
            onPress={dismissRejected}
            accessibilityRole="button"
            accessibilityHint="Cierra el aviso"
            style={[styles.notice, { backgroundColor: t.dangerBg }]}
          >
            <Icon name="warning" size={18} color={t.danger} />
            <Text style={{ color: t.danger, flex: 1, fontWeight: "600" }}>
              No se pudo marcar «{DELIVERY_STATUS_LABELS[rejected.action.to]}»: {rejected.message}
            </Text>
            <Icon name="close" size={18} color={t.danger} />
          </Pressable>
        )}

        {list.length === 0 && (
          <Text style={{ color: t.muted, textAlign: "center", marginTop: space.xl }}>
            {active.isPending ? "Cargando…" : active.isError ? "Sin conexión. Mostramos lo último cuando vuelva." : "No tenés repartos en curso."}
          </Text>
        )}
        {list.map((d) => (
          <DeliveryCard
            key={d.id}
            delivery={d}
            pending={pending.filter((p) => p.deliveryId === d.id)}
            rejected={rejected?.action.deliveryId === d.id ? rejected : null}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Si el cliente puede seguir el envío y, si no, qué hacer para que pueda (ADR 0022). */
function LocationNotice() {
  const t = useTheme();
  const { state, requestPermission, openSettings, retry } = useLocationSharing();
  if (state === "off") return null;

  const ok = state === "background" || state === "foreground" || state === "ask";
  const text = {
    background: "Compartís tu ubicación con el comercio y el cliente hasta que termines el envío.",
    foreground: backgroundSupported
      ? "Compartís tu ubicación solo con la app abierta. Volvé a abrirla para seguir con la pantalla apagada."
      : "Compartís tu ubicación solo con la app abierta (en Expo Go no hay segundo plano).",
    ask: "Voyya Repartidor usa tu ubicación mientras tenés un envío, también con la pantalla apagada o la app en segundo plano, para que el comercio y el cliente sigan el pedido. Deja de usarla cuando terminás.",
    denied: "Sin permiso de ubicación el cliente no puede seguir el envío.",
    gpsOff: "Prendé la ubicación del teléfono para que el cliente pueda seguir el envío.",
    unsupported: "Desde la web no se comparte la ubicación: usá la app.",
  }[state];
  const action =
    state === "ask"
      ? { label: "Continuar", onPress: () => void requestPermission() }
      : state === "denied"
        ? { label: "Abrir ajustes", onPress: openSettings }
        : state === "gpsOff"
          ? { label: "Reintentar", onPress: retry }
          : null;

  return (
    <View style={[styles.notice, { backgroundColor: ok ? t.successBg : t.dangerBg }]} accessibilityLiveRegion="polite">
      <Icon name={ok ? "location" : "warning"} size={18} color={ok ? t.success : t.danger} />
      <Text style={{ color: ok ? t.success : t.danger, flex: 1, fontWeight: "600" }}>{text}</Text>
      {action && (
        <Pressable onPress={action.onPress} accessibilityRole="button" hitSlop={6}>
          <Text style={{ color: ok ? t.success : t.danger, fontWeight: "800", textDecorationLine: "underline" }}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

function DeliveryCard({
  delivery: d,
  pending,
  rejected,
}: {
  delivery: Delivery;
  pending: PendingAction[];
  rejected: { action: PendingAction; message: string } | null;
}) {
  const t = useTheme();
  const router = useRouter();
  const { enqueue, dismissRejected } = useOutbox();
  const vehicle = useMe().data?.vehicle ?? "MOTO";
  const [withReason, setWithReason] = useState<CourierDeliveryAction | null>(null);
  const [reason, setReason] = useState("");
  const [askPin, setAskPin] = useState(false);
  const [pin, setPin] = useState("");
  // Recién tocado: los botones esperan, así un doble toque en «Ya lo retiré» no cae en «Entregado».
  const [justTapped, setJustTapped] = useState(false);
  useEffect(() => {
    if (!justTapped) return;
    const id = setTimeout(() => setJustTapped(false), 1500);
    return () => clearTimeout(id);
  }, [justTapped]);
  const waiting = pending.at(-1);
  // Sin señal se sigue desde lo último marcado, aunque falte mandarlo.
  const status = projectedStatus(d.status as DeliveryStatus, pending, d.id);
  const pickedUp = status === "PICKED_UP" || status === "ARRIVING_DROPOFF" || status === "DELIVERED";
  const notes = splitDeliveryNotes(d.dropoff.notes);
  const actions = courierDeliveryActions(status);
  const deliver = actions.find((a) => a.to === "DELIVERED");
  // Con el PIN mal, el campo vuelve a quedar abierto con el motivo al lado.
  const pinOpen = Boolean(deliver) && !d.pinLocked && (askPin || (rejected?.action.to === "DELIVERED" && d.pinRequired));

  const run = (a: CourierDeliveryAction, why: string | null = null, code: string | null = null) => {
    void enqueue(d.id, a.to, why, code);
    setJustTapped(true);
    setWithReason(null);
    setReason("");
    setAskPin(false);
    setPin("");
  };
  const choose = (a: CourierDeliveryAction) => {
    if (a.needsReason) setWithReason(a);
    else if (a.to === "DELIVERED" && d.pinRequired) setAskPin(true);
    else run(a);
  };

  return (
    <Card>
      <View style={styles.row}>
        <Text style={[styles.reference, { color: t.text }]}>{d.reference}</Text>
        <Badge label={waiting ? `${DELIVERY_STATUS_LABELS[waiting.to]}, ${justTapped ? "enviando" : "sin enviar"}` : DELIVERY_STATUS_LABELS[status]} />
      </View>

      <Stop
        icon="store"
        title={pickedUp ? "Retirado en" : "Retirá en"}
        name={d.pickup.name}
        address={d.pickup.address}
        phone={d.pickup.phone}
        muted={pickedUp}
        // Una API anterior no manda la ciudad ni el punto del comercio.
        city={d.city ?? null}
        point={d.pickup.location ?? null}
        vehicle={vehicle}
      />
      <Stop
        icon="location"
        title="Entregá a"
        name={d.recipient?.name ?? "—"}
        address={d.dropoff.address ?? d.dropoff.area}
        notes={notes.address}
        phone={d.recipient?.phone ?? null}
        city={d.city ?? null}
        point={d.dropoff.location}
        markedByCustomer={d.dropoff.location !== null}
        vehicle={vehicle}
      />
      <Text style={{ color: t.muted }}>{d.packageDescription}</Text>
      {/* Chat con el cliente (ADR 0058): solo en envíos de pedidos de Voyya. */}
      {d.orderId && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            d.chatUnread > 0 ? `Escribile al cliente. ${d.chatUnread} ${d.chatUnread === 1 ? "mensaje nuevo" : "mensajes nuevos"}` : "Escribile al cliente"
          }
          onPress={() => router.push({ pathname: "/chat/[deliveryId]", params: { deliveryId: d.id } })}
          style={({ pressed }) => [styles.chat, { backgroundColor: t.surface, transform: [{ scale: pressed ? 0.98 : 1 }] }]}
        >
          <Icon name="chat" size={20} color={t.text} />
          <Text style={{ color: t.text, fontWeight: "700", flex: 1 }}>Escribile al cliente</Text>
          {d.chatUnread > 0 && (
            <View style={[styles.unread, { backgroundColor: t.accent }]}>
              <Text style={styles.unreadText}>{d.chatUnread > 9 ? "9+" : d.chatUnread}</Text>
            </View>
          )}
          <Icon name="chevronRight" size={18} color={t.muted} />
        </Pressable>
      )}
      {!pickedUp && (
        <View style={styles.readiness}>
          <Icon name={d.pickupReady ? "check" : "clock"} size={18} color={d.pickupReady ? t.success : t.muted} />
          <Text style={{ color: d.pickupReady ? t.success : t.muted, fontWeight: "600", flex: 1 }}>
            {d.pickupReady ? "Ya está listo para retirar" : "El comercio todavía lo está preparando"}
          </Text>
        </View>
      )}
      {d.cashToCollectMinor > 0 && (
        <View style={[styles.cash, { backgroundColor: t.successBg }]}>
          <Icon name="cash" size={20} color={t.success} />
          <Text style={[styles.must, { color: t.success }]}>Cobrale {formatARS(d.cashToCollectMinor)} en efectivo al cliente</Text>
        </View>
      )}
      {/* Lo que no se puede olvidar: sin el vuelto o el DNI, la entrega falla en la puerta. */}
      {notes.change && <Must icon="cash" text={notes.change} />}
      {notes.askId && <Must icon="person" text={notes.askId} />}
      <Text style={{ color: t.muted, fontSize: 13 }}>
        Te pagan {formatARS(d.courierFeeMinor)}
        {d.tipMinor > 0 ? ` + ${formatARS(d.tipMinor)} de propina` : ""}
      </Text>

      {d.pinRequired && deliver && (d.pinLocked || !pinOpen) && (
        <Text style={{ color: d.pinLocked ? t.danger : t.muted, fontSize: 13 }}>
          {d.pinLocked
            ? "PIN bloqueado por demasiados intentos: llamá al comercio para que lo desbloquee."
            : "Para marcarlo entregado pedile al cliente su PIN de 4 dígitos."}
        </Text>
      )}

      {waiting && !justTapped && (
        <View style={[styles.cash, { backgroundColor: t.primarySoft }]} accessibilityLiveRegion="polite">
          <Icon name="sync" size={18} color={t.text} />
          <Text style={{ color: t.text, flex: 1 }}>
            Guardamos «{DELIVERY_STATUS_LABELS[waiting.to]}» en el teléfono y lo mandamos cuando haya señal.
            {waiting.pin ? " Todavía no pudimos comprobar el PIN: confirmalo con el cliente antes de irte." : ""}
          </Text>
        </View>
      )}
      {rejected && (
        <Pressable
          onPress={dismissRejected}
          accessibilityRole="button"
          accessibilityHint="Cierra el aviso"
          accessibilityLiveRegion="assertive"
          style={[styles.cash, { backgroundColor: t.dangerBg }]}
        >
          <Icon name="warning" size={20} color={t.danger} />
          <Text style={[styles.must, { color: t.danger }]}>
            No quedó como «{DELIVERY_STATUS_LABELS[rejected.action.to]}». {rejected.message}
          </Text>
          <Icon name="close" size={18} color={t.danger} />
        </Pressable>
      )}

      {pinOpen && deliver ? (
        <View style={{ gap: space.sm }}>
          <TextInput
            value={pin}
            onChangeText={(v) => setPin(v.replace(/[^0-9]/g, "").slice(0, 4))}
            placeholder="PIN"
            placeholderTextColor={t.muted}
            accessibilityLabel="PIN de entrega"
            keyboardType="number-pad"
            autoFocus
            style={[styles.input, styles.pin, { backgroundColor: t.surface, color: t.text }]}
          />
          <View style={styles.actions}>
            <ActionButton
              label="Volver"
              tone="neutral"
              onPress={() => {
                setAskPin(false);
                setPin("");
                if (rejected) dismissRejected();
              }}
            />
            <ActionButton label="Confirmar entrega" tone="primary" disabled={pin.length !== 4} onPress={() => run(deliver, null, pin)} />
          </View>
        </View>
      ) : withReason ? (
        <View style={{ gap: space.sm }}>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Contanos qué pasó"
            placeholderTextColor={t.muted}
            accessibilityLabel="Motivo"
            autoFocus
            style={[styles.input, { backgroundColor: t.surface, color: t.text }]}
          />
          <View style={styles.actions}>
            <ActionButton label="Volver" tone="neutral" onPress={() => setWithReason(null)} />
            <ActionButton label={withReason.label} tone="danger" disabled={reason.trim().length < 3} onPress={() => run(withReason, reason.trim())} />
          </View>
        </View>
      ) : (
        <View style={styles.actions}>
          {actions.map((a) => (
            <ActionButton key={a.to} label={a.label} tone={a.tone} disabled={justTapped} onPress={() => choose(a)} />
          ))}
        </View>
      )}
    </Card>
  );
}

/** Algo que el repartidor tiene que hacer sí o sí: llevar vuelto, pedir el DNI. */
function Must({ icon, text }: { icon: IconName; text: string }) {
  const t = useTheme();
  return (
    <View style={[styles.cash, styles.mustBox, { borderColor: t.text }]}>
      <Icon name={icon} size={20} color={t.text} />
      {/* El importe no se parte en dos renglones. */}
      <Text style={[styles.must, { color: t.text }]}>{text.replace(/\$ /g, "$\u00a0")}</Text>
    </View>
  );
}

function Stop({
  icon,
  title,
  name,
  address,
  notes,
  phone,
  muted,
  city,
  point,
  markedByCustomer = false,
  vehicle,
}: {
  icon: IconName;
  title: string;
  name: string;
  address: string;
  notes?: string | null;
  phone: string | null;
  muted?: boolean;
  city: string | null;
  /** Punto exacto del comercio o del cliente (ADR 0023): se navega ahí en vez de buscar la dirección. */
  point: { lat: number; lng: number } | null;
  markedByCustomer?: boolean;
  vehicle: Vehicle;
}) {
  const t = useTheme();
  return (
    <View style={[styles.stop, { opacity: muted ? 0.55 : 1 }]}>
      <Icon name={icon} size={20} color={t.primary} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: t.muted, fontSize: 12, fontWeight: "600" }}>{title}</Text>
        <Text style={{ color: t.text, fontWeight: "700" }}>{name}</Text>
        <Text style={{ color: t.text }}>{address}</Text>
        {notes && <Text style={{ color: t.muted }}>{notes}</Text>}
        {markedByCustomer && <Text style={{ color: t.success, fontSize: 12, fontWeight: "700" }}>El cliente marcó su puerta en el mapa</Text>}
      </View>
      <View style={styles.stopActions}>
        <RoundButton
          icon="map"
          label={`Abrir ${address} en el mapa`}
          onPress={() => void Linking.openURL(directionsUrl({ address, city, point, vehicle }))}
        />
        {phone && <RoundButton icon="phone" label={`Llamar a ${name}`} onPress={() => void Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`)} />}
      </View>
    </View>
  );
}

function RoundButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={[styles.round, { backgroundColor: t.surface }]}>
      <Icon name={icon} size={18} color={t.text} />
    </Pressable>
  );
}

function ActionButton({ label, tone, onPress, disabled }: { label: string; tone: "primary" | "neutral" | "danger"; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  const colors = {
    primary: { bg: t.primary, fg: t.primaryText, border: t.primary },
    neutral: { bg: "transparent", fg: t.text, border: t.border },
    danger: { bg: "transparent", fg: t.danger, border: t.danger },
  }[tone];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.action,
        { backgroundColor: colors.bg, borderColor: colors.border, opacity: disabled ? 0.4 : pressed ? 0.85 : 1 },
      ]}
    >
      <Text style={{ color: colors.fg, fontWeight: "800" }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chat: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.md, padding: space.md },
  unread: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" },
  unreadText: { color: "#ffffff", fontSize: 12, fontWeight: "800" },
  content: { padding: space.lg, gap: space.md },
  title: { fontFamily: font.display, fontSize: 28, fontWeight: "800", letterSpacing: -0.4 },
  notice: { flexDirection: "row", gap: space.sm, alignItems: "center", borderRadius: radius.md, padding: space.md },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  reference: { fontFamily: font.display, fontSize: 18, fontWeight: "800", fontVariant: ["tabular-nums"] },
  stop: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  stopActions: { flexDirection: "row", gap: space.sm },
  round: { width: 38, height: 38, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  cash: { flexDirection: "row", gap: space.sm, alignItems: "center", borderRadius: radius.md, padding: space.md },
  // Borde y no color: el rojo es de los errores y el verde, de lo que se cobra.
  mustBox: { borderWidth: 2 },
  must: { flex: 1, fontSize: 16, lineHeight: 21, fontWeight: "700" },
  readiness: { flexDirection: "row", gap: space.sm, alignItems: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  action: { flexGrow: 1, borderWidth: 1.5, borderRadius: radius.pill, paddingVertical: 12, paddingHorizontal: space.md, alignItems: "center" },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16 },
  pin: { fontSize: 28, fontWeight: "800", letterSpacing: 12, textAlign: "center" },
});
