import { DELIVERY_STATUS_LABELS, type DeliveryStatus, deliveryStage, orderDeliveries, projectedStatus } from "@pedilo/domain";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CurrentDelivery, DeliveryActions, NextDelivery } from "@/components/current-delivery";
import { Icon, type IconName } from "@/components/icon";
import { Text } from "@/components/text";
import { Button } from "@/components/ui";
import { useMe, useMyDeliveries } from "@/lib/api";
import { backgroundSupported, useLocationSharing } from "@/lib/location";
import { useOutbox } from "@/lib/outbox";
import { usePullToRefresh } from "@/lib/refresh";
import { font, radius, space, useTheme } from "@/lib/theme";

const timeFormat = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** Cuánto esperan los botones después de un toque o de cambiar de envío. */
const LOCK_MS = 1_500;
const NOTICE_MS = 6_000;

/** El envío que está en pantalla y cómo lo dejó el repartidor, si ya lo terminó. */
interface Focus {
  id: string;
  reference: string;
  finished: DeliveryStatus | null;
}
const focusOn = (d: { id: string; reference: string; status: DeliveryStatus }): Focus => ({
  id: d.id,
  reference: d.reference,
  finished: deliveryStage(d.status) === "DONE" ? d.status : null,
});

/**
 * Un envío por vez, con lo que hace falta en este paso y los botones siempre abajo (ADR 0083). El de
 * la pantalla cambia solo si se termina, si se retira algo y hay más para retirar ahí, o si el
 * repartidor toca otro: los datos nuevos nunca lo cambian bajo el dedo. Las acciones van por la cola.
 */
export default function ActiveScreen() {
  const t = useTheme();
  const router = useRouter();
  const active = useMyDeliveries("active");
  const vehicle = useMe().data?.vehicle ?? "MOTO";
  const { pending, rejected, dismissRejected, enqueue, flush } = useOutbox();
  const { refetch } = active;
  const pull = usePullToRefresh(useCallback(() => Promise.all([flush(), refetch()]), [flush, refetch]));

  /** Con el estado que marcó el repartidor, aunque falte mandarlo. */
  const list = useMemo(
    () => (active.data ?? []).map((d) => ({ ...d, status: projectedStatus(d.status as DeliveryStatus, pending, d.id) })),
    [active.data, pending],
  );

  const [focus, setFocus] = useState<Focus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  const current = list.find((d) => d.id === focus?.id) ?? null;
  if (!current && active.data && (focus || list.length > 0)) {
    // Primera vez, o el de la pantalla ya no está (se entregó, se canceló): sigue el próximo.
    if (focus) {
      setNotice(
        focus.finished === "DELIVERED"
          ? `Entregaste ${focus.reference}.`
          : focus.finished
            ? `${focus.reference} quedó como «${DELIVERY_STATUS_LABELS[focus.finished]}».`
            : `${focus.reference} ya no está entre tus envíos.`,
      );
      setLocked(true);
    }
    const first = orderDeliveries(list)[0];
    setFocus(first ? focusOn(first) : null);
  }
  const rest = orderDeliveries(list.filter((d) => d.id !== current?.id));
  const next = rest.find((d) => deliveryStage(d.status) !== "DONE");

  useEffect(() => {
    if (!locked) return;
    const id = setTimeout(() => setLocked(false), LOCK_MS);
    return () => clearTimeout(id);
  }, [locked, focus]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  const show = (d: (typeof list)[number]) => {
    setFocus(focusOn(d));
    setLocked(true);
  };

  const rejectedHere = rejected && rejected.action.deliveryId === current?.id ? rejected : null;
  const rejectedOther = rejected && !rejectedHere ? list.find((d) => d.id === rejected.action.deliveryId) : undefined;
  // El servidor no aceptó el final: si después desaparece, no fue por eso.
  if (rejectedHere && focus?.finished) setFocus({ ...focus, finished: null });
  const pendingElsewhere = pending.filter((p) => p.deliveryId !== current?.id).length;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: t.background }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          // Cada envío arranca desde arriba.
          key={`envio-${current?.id ?? "ninguno"}`}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.primary} />}
        >
          {notice && <Notice icon="check" text={notice} tone="success" onPress={() => setNotice(null)} />}
          {active.isError && current && (
            <Notice
              icon="sync"
              text={`Sin conexión. Ves lo último que recibimos, a las ${timeFormat.format(new Date(active.dataUpdatedAt))}. Podés seguir marcando tus envíos.`}
            />
          )}
          {pendingElsewhere > 0 && (
            <Notice
              icon="sync"
              text={`${pendingElsewhere === 1 ? "1 cambio pendiente de enviar. Se manda solo" : `${pendingElsewhere} cambios pendientes de enviar. Se mandan solos`} cuando vuelva la señal.`}
            />
          )}
          {rejected && !rejectedHere && (
            <Notice
              icon="warning"
              tone="danger"
              text={`${rejectedOther ? `${rejectedOther.reference} no quedó` : "Un envío no quedó"} como «${DELIVERY_STATUS_LABELS[rejected.action.to]}». ${rejected.message}`}
              action={rejectedOther ? "Ver el envío" : "Cerrar"}
              onPress={() => (rejectedOther ? show(rejectedOther) : dismissRejected())}
            />
          )}
          {current && <LocationNotice place="top" />}

          {!current && (
            <View style={styles.empty}>
              <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
                {active.isPending ? "Cargando…" : active.isError ? "Sin conexión" : "No tenés envíos en curso"}
              </Text>
              {!active.isPending && (
                <Text style={[styles.lede, { color: t.muted }]}>
                  {active.isError ? "Mostramos tus envíos cuando vuelva la señal." : "Cuando aceptes una oferta, acá vas a ver a dónde ir."}
                </Text>
              )}
              {active.isSuccess && <Button label="Ver ofertas" onPress={() => router.navigate("/")} style={{ alignSelf: "flex-start", marginTop: space.sm }} />}
            </View>
          )}

          {current && <CurrentDelivery delivery={current} status={current.status} vehicle={vehicle} />}

          {rest.length > 0 && (
            <View>
              <Text style={[styles.nextTitle, { color: t.text }]} accessibilityRole="header">
                {rest.length === 1 ? "Después, 1 envío más" : `Después, ${rest.length} envíos más`}
              </Text>
              {rest.map((d) => (
                <NextDelivery key={d.id} delivery={d} status={d.status} unsent={pending.some((p) => p.deliveryId === d.id)} onPress={() => show(d)} />
              ))}
            </View>
          )}
          {current && <LocationNotice place="bottom" />}
        </ScrollView>

        {current && (
          <DeliveryActions
            key={`acciones-${current.id}`}
            delivery={current}
            status={current.status}
            waiting={pending.filter((p) => p.deliveryId === current.id).at(-1)}
            rejected={rejectedHere}
            locked={locked}
            onRun={(a, reason, pin) => {
              void enqueue(current.id, a.to, reason, pin);
              setLocked(true);
              const marked = { ...current, status: a.to };
              // Recién retirado: si hay más para retirar ahí, va primero. Si no, sigue el mismo.
              const after = a.to === "PICKED_UP" ? orderDeliveries(list.map((d) => (d.id === current.id ? marked : d)), current.id)[0]! : marked;
              setFocus(focusOn(after));
              setNotice(after.id !== current.id ? `Retiraste ${current.reference}. Hay otro listo en el mismo comercio.` : null);
            }}
            onDismissRejected={dismissRejected}
            onNext={next ? () => show(next) : null}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Notice({
  icon,
  text,
  tone = "neutral",
  action,
  onPress,
}: {
  icon: IconName;
  text: string;
  tone?: "neutral" | "success" | "danger";
  action?: string;
  onPress?: () => void;
}) {
  const t = useTheme();
  const c = { neutral: { bg: t.surface, fg: t.text }, success: { bg: t.successBg, fg: t.success }, danger: { bg: t.dangerBg, fg: t.danger } }[tone];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLiveRegion="polite"
      style={[styles.notice, { backgroundColor: c.bg }]}
    >
      <Icon name={icon} size={20} color={c.fg} />
      <Text style={[styles.noticeText, { color: c.fg }]}>
        {text}
        {action ? " " : ""}
        {action && <Text style={{ color: c.fg, fontWeight: "800", textDecorationLine: "underline" }}>{action}</Text>}
      </Text>
    </Pressable>
  );
}

/**
 * Si el cliente puede seguir el envío y, si no, qué hacer para que pueda (ADR 0022). Arriba si hay
 * algo para hacer; cuando ya funciona, abajo y sin color, para no correr la dirección.
 */
function LocationNotice({ place }: { place: "top" | "bottom" }) {
  const t = useTheme();
  const { state, requestPermission, openSettings, retry } = useLocationSharing();
  if (state === "off") return null;
  const working = state === "background" || state === "foreground";
  if (working !== (place === "bottom")) return null;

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
  if (working) {
    return (
      <View style={styles.sharing}>
        <Icon name="location" size={18} color={t.muted} />
        <Text style={[styles.sharingText, { color: t.muted }]}>{text}</Text>
      </View>
    );
  }
  const action =
    state === "ask"
      ? { label: "Continuar", onPress: () => void requestPermission() }
      : state === "denied"
        ? { label: "Abrir ajustes", onPress: openSettings }
        : state === "gpsOff"
          ? { label: "Reintentar", onPress: retry }
          : null;
  return (
    <Notice
      icon={state === "ask" ? "location" : "warning"}
      tone={state === "ask" ? "success" : "danger"}
      text={text}
      {...(action && { action: action.label, onPress: action.onPress })}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, flexGrow: 1 },
  title: { fontFamily: font.display, fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.4 },
  lede: { fontSize: 17, lineHeight: 23 },
  empty: { flexGrow: 1, justifyContent: "center", gap: space.sm },
  notice: { flexDirection: "row", gap: space.sm, alignItems: "center", borderRadius: radius.md, padding: space.md },
  noticeText: { flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "600" },
  nextTitle: { fontFamily: font.display, fontSize: 20, fontWeight: "800", paddingBottom: space.md },
  sharing: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  sharingText: { flex: 1, fontSize: 14, lineHeight: 19 },
});
