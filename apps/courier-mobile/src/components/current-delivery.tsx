import {
  type CourierDeliveryAction,
  courierDeliveryActions,
  DELIVERY_STATUS_LABELS,
  deliveryStage,
  type DeliveryStatus,
  directionsUrl,
  formatARS,
  splitDeliveryNotes,
  type Vehicle,
} from "@pedilo/domain";
import { useRouter } from "expo-router";
import { type ReactNode, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "@/components/icon";
import { Text, TextInput } from "@/components/text";
import type { Delivery } from "@/lib/api";
import type { PendingAction } from "@/lib/outbox";
import { font, radius, space, useTheme } from "@/lib/theme";

/** El importe no se parte en dos renglones. */
const keepAmounts = (text: string) => text.replace(/\$ /g, "$ ");
const call = (phone: string) => void Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`);

// ---------------------------------------------------------------------------
// El envío de ahora: a dónde ir, a quién llamar y cuánto cobrar (ADR 0083)
// ---------------------------------------------------------------------------

/** Solo lo del paso actual. Todo lo demás del envío está en «Ver todo el envío». */
export function CurrentDelivery({ delivery: d, status, vehicle }: { delivery: Delivery; status: DeliveryStatus; vehicle: Vehicle }) {
  const t = useTheme();
  const [showAll, setShowAll] = useState(false);
  const picking = deliveryStage(status) === "PICKUP";
  const notes = splitDeliveryNotes(d.dropoff.notes);
  const customer = d.recipient?.name ?? "el cliente";
  const customerPhone = d.recipient?.phone ?? null;
  const shopPhone = d.pickup.phone;
  const dropoffAddress = d.dropoff.address ?? d.dropoff.area;
  // Una API anterior no manda la ciudad ni el punto del comercio.
  const toPickup = directionsUrl({ address: d.pickup.address, city: d.city ?? null, point: d.pickup.location ?? null, vehicle });
  const toDropoff = directionsUrl({ address: dropoffAddress, city: d.city ?? null, point: d.dropoff.location, vehicle });
  const pay = `${formatARS(d.courierFeeMinor)}${d.tipMinor > 0 ? ` + ${formatARS(d.tipMinor)} de propina` : ""}`;

  const contactCustomer = (customerPhone || d.orderId) && (
    <View style={styles.pair}>
      {customerPhone && <WideButton icon="phone" label="Llamar" accessibilityLabel={`Llamar a ${customer}`} onPress={() => call(customerPhone)} />}
      {/* Chat con el cliente (ADR 0058): solo en envíos de pedidos de Voyya. */}
      {d.orderId && <ChatButton deliveryId={d.id} unread={d.chatUnread} />}
    </View>
  );

  return (
    <View style={styles.current}>
      <View style={styles.heading}>
        <Text style={[styles.step, { color: t.muted }]} accessibilityRole="header">
          {picking ? "Retirá en" : `Entregá a ${customer}`}
        </Text>
        <Text style={[styles.reference, { color: t.text }]} accessibilityLabel={`Pedido ${d.reference}`}>
          {d.reference}
        </Text>
      </View>

      <View style={{ gap: space.xs }}>
        {/* Lo que se busca en la calle: el local por su nombre; la casa por su dirección. */}
        <Text style={[styles.place, { color: t.text }]}>{picking ? d.pickup.name : dropoffAddress}</Text>
        {picking && <Text style={[styles.detail, { color: t.text }]}>{d.pickup.address}</Text>}
        {!picking && notes.address && <Text style={[styles.detail, { color: t.text }]}>{notes.address}</Text>}
        {!picking && d.dropoff.location && <Text style={[styles.small, { color: t.success }]}>El cliente marcó su puerta en el mapa</Text>}
      </View>

      <View style={{ gap: space.sm }}>
        <WideButton
          icon="map"
          label="Cómo llegar"
          accessibilityLabel={`Cómo llegar a ${picking ? d.pickup.name : dropoffAddress}`}
          onPress={() => void Linking.openURL(picking ? toPickup : toDropoff)}
        />
        {picking ? shopPhone && <WideButton icon="phone" label="Llamar al comercio" onPress={() => call(shopPhone)} /> : contactCustomer}
      </View>

      {picking && (
        <View style={{ gap: space.sm }}>
          <View style={styles.line}>
            <Icon name={d.pickupReady ? "check" : "clock"} size={22} color={d.pickupReady ? t.success : t.muted} />
            <Text style={[styles.detail, { color: d.pickupReady ? t.success : t.muted, flex: 1, fontWeight: "600" }]}>
              {d.pickupReady ? "Ya está listo para retirar" : "El comercio todavía lo está preparando"}
            </Text>
          </View>
          <View style={styles.line}>
            <Icon name="orders" size={22} color={t.muted} />
            <Text style={[styles.detail, { color: t.text, flex: 1 }]}>{d.packageDescription}</Text>
          </View>
        </View>
      )}

      {d.cashToCollectMinor > 0 && (
        <View style={[styles.money, { backgroundColor: t.successBg }]}>
          <Text style={[styles.detail, { color: t.success, fontWeight: "600", flexGrow: 1 }]}>{picking ? "Al entregar, cobrá" : "Cobrá en efectivo"}</Text>
          <Text style={[styles.amount, { color: t.success }]}>{keepAmounts(formatARS(d.cashToCollectMinor))}</Text>
        </View>
      )}
      {/* Lo que no se puede olvidar: sin el vuelto o el DNI, la entrega falla en la puerta. */}
      {notes.change && <Must icon="cash" text={keepAmounts(notes.change)} />}
      {notes.askId && <Must icon="person" text={notes.askId} />}

      <Pressable
        onPress={() => setShowAll(!showAll)}
        accessibilityRole="button"
        accessibilityState={{ expanded: showAll }}
        style={({ pressed }) => [styles.toggle, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={[styles.toggleText, { color: t.text }]}>{showAll ? "Ver menos" : "Ver todo el envío"}</Text>
        <View style={{ transform: [{ rotate: showAll ? "180deg" : "0deg" }] }}>
          <Icon name="chevronDown" size={20} color={t.text} />
        </View>
      </Pressable>

      {showAll && (
        <View style={[styles.all, { borderColor: t.border }]}>
          <Fact label="Te pagan" value={keepAmounts(pay)} />
          {picking ? (
            <>
              <Fact label={`Después, entregá a ${customer}`} value={notes.address ? `${dropoffAddress}. ${notes.address}` : dropoffAddress} />
              <WideButton icon="map" label="Cómo llegar al cliente" onPress={() => void Linking.openURL(toDropoff)} />
              {contactCustomer}
            </>
          ) : (
            <>
              <Fact label="Llevás" value={d.packageDescription} />
              <Fact label="Lo retiraste en" value={`${d.pickup.name}, ${d.pickup.address}`} />
              <WideButton icon="map" label="Volver al comercio" onPress={() => void Linking.openURL(toPickup)} />
              {shopPhone && <WideButton icon="phone" label="Llamar al comercio" onPress={() => call(shopPhone)} />}
            </>
          )}
        </View>
      )}
    </View>
  );
}

function ChatButton({ deliveryId, unread }: { deliveryId: string; unread: number }) {
  const router = useRouter();
  return (
    <WideButton
      icon="chat"
      label="Escribirle"
      accessibilityLabel={unread > 0 ? `Escribirle al cliente. ${unread} ${unread === 1 ? "mensaje nuevo" : "mensajes nuevos"}` : "Escribirle al cliente"}
      onPress={() => router.push({ pathname: "/chat/[deliveryId]", params: { deliveryId } })}
    >
      <Unread count={unread} />
    </WideButton>
  );
}

function Unread({ count }: { count: number }) {
  const t = useTheme();
  if (count === 0) return null;
  return (
    <View style={[styles.unread, { backgroundColor: t.accent }]}>
      <Text style={[styles.unreadText, { color: t.accentText }]}>{count > 9 ? "9+" : count}</Text>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 2 }}>
      <Text style={[styles.small, { color: t.muted }]}>{label}</Text>
      <Text style={[styles.detail, { color: t.text }]}>{value}</Text>
    </View>
  );
}

/** Algo que el repartidor tiene que hacer sí o sí: llevar vuelto, pedir el DNI. */
function Must({ icon, text }: { icon: IconName; text: string }) {
  const t = useTheme();
  return (
    <View style={[styles.must, { borderColor: t.text }]}>
      <Icon name={icon} size={22} color={t.text} />
      <Text style={[styles.detail, { color: t.text, fontWeight: "700", flex: 1 }]}>{text}</Text>
    </View>
  );
}

function WideButton({
  icon,
  label,
  accessibilityLabel,
  onPress,
  children,
}: {
  icon: IconName;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  children?: ReactNode;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [styles.wide, { backgroundColor: t.surface, opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} size={22} color={t.text} />
      <Text style={[styles.wideText, { color: t.text }]}>{label}</Text>
      {children}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Los botones, siempre abajo
// ---------------------------------------------------------------------------

export function DeliveryActions({
  delivery: d,
  status,
  waiting,
  rejected,
  locked,
  onRun,
  onDismissRejected,
  onNext,
}: {
  delivery: Delivery;
  /** Contando lo que falta mandar. */
  status: DeliveryStatus;
  waiting: PendingAction | undefined;
  rejected: { action: PendingAction; message: string } | null;
  /** Recién tocado, o cambió el envío de la pantalla: un toque de más no cae en otro botón. */
  locked: boolean;
  onRun: (action: CourierDeliveryAction, reason: string | null, pin: string | null) => void;
  onDismissRejected: () => void;
  /** Terminado sin señal: pasar al que sigue. */
  onNext: (() => void) | null;
}) {
  const t = useTheme();
  const [withReason, setWithReason] = useState<CourierDeliveryAction | null>(null);
  const [reason, setReason] = useState("");
  const [askPin, setAskPin] = useState(false);
  const [pin, setPin] = useState("");

  const actions = courierDeliveryActions(status);
  const main = actions.find((a) => a.tone === "primary");
  const others = actions.filter((a) => a !== main);
  const deliver = actions.find((a) => a.to === "DELIVERED");
  // Con el PIN mal, el campo vuelve a quedar abierto con el motivo al lado.
  const pinOpen = Boolean(deliver) && !d.pinLocked && (askPin || (rejected?.action.to === "DELIVERED" && d.pinRequired));
  const reasonOpen = withReason !== null && actions.some((a) => a.to === withReason.to);

  const run = (a: CourierDeliveryAction, why: string | null = null, code: string | null = null) => {
    onRun(a, why, code);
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

  let buttons: ReactNode = null;
  if (waiting && locked) buttons = <MainButton label="Enviando…" disabled onPress={() => undefined} />;
  else if (pinOpen && deliver) {
    buttons = (
      <>
        <Text style={[styles.detail, { color: t.text }]}>Pedile al cliente su PIN de 4 dígitos.</Text>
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
        <View style={styles.pair}>
          <QuietButton
            label="Volver"
            onPress={() => {
              setAskPin(false);
              setPin("");
              if (rejected) onDismissRejected();
            }}
          />
          <MainButton label="Confirmar entrega" disabled={pin.length !== 4 || locked} onPress={() => run(deliver, null, pin)} />
        </View>
      </>
    );
  } else if (withReason && reasonOpen) {
    buttons = (
      <>
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Contanos qué pasó"
          placeholderTextColor={t.muted}
          accessibilityLabel="Motivo"
          autoFocus
          style={[styles.input, { backgroundColor: t.surface, color: t.text }]}
        />
        <View style={styles.pair}>
          <QuietButton label="Volver" onPress={() => setWithReason(null)} />
          <MainButton label={withReason.label} danger disabled={reason.trim().length < 3 || locked} onPress={() => run(withReason, reason.trim())} />
        </View>
      </>
    );
  } else if (main) {
    buttons = (
      <>
        <MainButton label={main.label} disabled={locked} onPress={() => choose(main)} />
        <View style={styles.pair}>
          {others.map((a) => (
            <QuietButton key={a.to} label={a.label} danger={a.tone === "danger"} disabled={locked} onPress={() => choose(a)} />
          ))}
        </View>
      </>
    );
  } else if (onNext) buttons = <MainButton label="Seguir con el próximo" disabled={locked} onPress={onNext} />;

  return (
    <View style={[styles.footer, { backgroundColor: t.card, borderColor: t.border }]}>
      {waiting && !locked && (
        <View style={[styles.note, { backgroundColor: t.surface }]} accessibilityLiveRegion="polite">
          <Icon name="sync" size={20} color={t.text} />
          <Text style={[styles.noteText, { color: t.text }]}>
            Guardamos «{DELIVERY_STATUS_LABELS[waiting.to]}» en el teléfono y lo mandamos cuando haya señal.
            {waiting.pin ? " Todavía no pudimos comprobar el PIN: confirmalo con el cliente antes de irte." : ""}
          </Text>
        </View>
      )}
      {rejected && (
        <Pressable
          onPress={onDismissRejected}
          accessibilityRole="button"
          accessibilityHint="Cierra el aviso"
          accessibilityLiveRegion="assertive"
          style={[styles.note, { backgroundColor: t.dangerBg }]}
        >
          <Icon name="warning" size={20} color={t.danger} />
          <Text style={[styles.noteText, { color: t.danger, fontWeight: "700" }]}>
            No quedó como «{DELIVERY_STATUS_LABELS[rejected.action.to]}». {rejected.message}
          </Text>
          <Icon name="close" size={20} color={t.danger} />
        </Pressable>
      )}
      {deliver && d.pinLocked && (
        <View style={[styles.note, { backgroundColor: t.dangerBg }]}>
          <Icon name="warning" size={20} color={t.danger} />
          <Text style={[styles.noteText, { color: t.danger, fontWeight: "700" }]}>
            PIN bloqueado por demasiados intentos: llamá al comercio para que lo desbloquee.
          </Text>
        </View>
      )}
      {buttons}
    </View>
  );
}

function MainButton({ label, onPress, disabled, danger }: { label: string; onPress: () => void; disabled?: boolean; danger?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => [styles.main, { backgroundColor: danger ? t.danger : t.primary, opacity: disabled ? 0.4 : pressed ? 0.85 : 1 }]}
    >
      <Text style={[styles.mainText, { color: t.primaryText }]}>{label}</Text>
    </Pressable>
  );
}

function QuietButton({ label, onPress, disabled, danger }: { label: string; onPress: () => void; disabled?: boolean; danger?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={({ pressed }) => [styles.quiet, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
    >
      <Text style={[styles.quietText, { color: danger ? t.danger : t.text }]}>{label}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Los que siguen
// ---------------------------------------------------------------------------

/** Un renglón por envío que espera. Tocarlo lo pasa al frente: el orden lo decide el repartidor. */
export function NextDelivery({ delivery: d, status, unsent, onPress }: { delivery: Delivery; status: DeliveryStatus; unsent: boolean; onPress: () => void }) {
  const t = useTheme();
  const stage = deliveryStage(status);
  const address = d.dropoff.address ?? d.dropoff.area;
  const title = stage === "PICKUP" ? `Retirá en ${d.pickup.name}` : stage === "DROPOFF" ? `Entregá en ${address}` : address;
  const detail =
    stage === "PICKUP"
      ? `${d.reference} para ${address}. ${d.pickupReady ? "Está listo" : "Se está preparando"}`
      : `${d.reference}${d.recipient ? ` de ${d.recipient.name}` : ""}. ${DELIVERY_STATUS_LABELS[status]}`;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityHint="Lo pasa al frente"
      style={({ pressed }) => [styles.next, { borderColor: t.border, opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon name={stage === "PICKUP" ? "store" : stage === "DROPOFF" ? "location" : "check"} size={22} color={t.text} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.detail, { color: t.text, fontWeight: "700" }]}>{title}</Text>
        <Text style={[styles.small, { color: t.muted }]}>
          {detail}
          {unsent ? ", sin enviar" : ""}
        </Text>
      </View>
      <Unread count={d.chatUnread} />
      <Icon name="chevronRight" size={20} color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  current: { gap: space.lg },
  heading: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.md },
  step: { fontSize: 18, lineHeight: 24, fontWeight: "600", flexShrink: 1 },
  reference: { fontFamily: font.display, fontSize: 18, fontWeight: "800", fontVariant: ["tabular-nums"] },
  place: { fontFamily: font.display, fontSize: 32, lineHeight: 36, fontWeight: "800", letterSpacing: -0.6 },
  detail: { fontSize: 17, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19, fontWeight: "500" },
  line: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  money: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, borderRadius: radius.md, padding: space.md },
  amount: { fontFamily: font.display, fontSize: 26, fontWeight: "800", fontVariant: ["tabular-nums"] },
  // Borde y no color: el rojo es de los errores y el verde, de lo que se cobra.
  must: { flexDirection: "row", gap: space.sm, alignItems: "center", borderWidth: 2, borderRadius: radius.md, padding: space.md },
  toggle: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44, alignSelf: "flex-start" },
  toggleText: { fontSize: 16, fontWeight: "600" },
  all: { gap: space.md, borderTopWidth: 1, paddingTop: space.lg },
  pair: { flexDirection: "row", gap: space.sm },
  wide: {
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
  },
  wideText: { fontSize: 16, fontWeight: "700", flexShrink: 1, textAlign: "center" },
  unread: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" },
  unreadText: { fontSize: 13, fontWeight: "800" },
  footer: { borderTopWidth: 1, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.sm, gap: space.sm },
  note: { flexDirection: "row", gap: space.sm, alignItems: "center", borderRadius: radius.md, padding: space.md },
  noteText: { flex: 1, fontSize: 15, lineHeight: 20 },
  main: { flexGrow: 1, minHeight: 56, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg },
  mainText: { fontSize: 18, fontWeight: "800" },
  quiet: { flexGrow: 1, minHeight: 48, alignItems: "center", justifyContent: "center", paddingHorizontal: space.md },
  quietText: { fontSize: 16, fontWeight: "700" },
  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 17 },
  pin: { fontSize: 28, fontWeight: "800", letterSpacing: 12, textAlign: "center" },
  next: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 64, borderTopWidth: 1, paddingVertical: space.md },
});
