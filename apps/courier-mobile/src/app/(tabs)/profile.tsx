import { unwrap } from "@pedilo/api-client";
import { formatARS, VEHICLE_LABELS } from "@pedilo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { ScrollView, StyleSheet, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PickupRating } from "@/components/pickup-rating";
import { Text } from "@/components/text";
import { Button, Card, Field, Loading } from "@/components/ui";
import { api, type Courier, useBalances, useMe, useMyDeliveries } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useUsageSharing } from "@/lib/analytics";
import { privacyPolicyUrl } from "@/lib/config";
import { font, space, useTheme } from "@/lib/theme";

const dateFormat = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Perfil, tarifa mínima e historial de repartos terminados. */
export default function ProfileScreen() {
  const t = useTheme();
  const queryClient = useQueryClient();
  const { email, signOut } = useAuth();
  const me = useMe();
  const done = useMyDeliveries("done");
  const balances = useBalances();
  const usage = useUsageSharing();
  const ratings = useQuery({ queryKey: ["courier", "ratings"], queryFn: () => unwrap(api.GET("/v1/courier/ratings")) });
  const [minFee, setMinFee] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (minFeeMinor: number) => unwrap(api.PATCH("/v1/courier/me", { body: { minFeeMinor } })),
    onSuccess: (data) => {
      queryClient.setQueryData<Courier | null>(["courier", "me"], (old) => (old ? { ...old, ...data } : old));
      setMinFee(null);
    },
  });

  if (!me.data) return <Loading />;
  const c = me.data;
  const minFeeValue = minFee ?? String(c.minFeeMinor / 100);
  const parsed = Math.round(Number(minFeeValue.replace(",", ".")) * 100);
  const today = dayKey(new Date());
  const todayDeliveries = (done.data ?? []).filter((d) => {
    const completedAt = d.deliveredAt ?? (d.status === "DELIVERY_FAILED" ? d.updatedAt : null);
    return completedAt !== null && dayKey(new Date(completedAt)) === today;
  });
  const todayCompleted = todayDeliveries.filter((d) => d.status === "DELIVERED");
  const todayFailed = todayDeliveries.filter((d) => d.status === "DELIVERY_FAILED");
  const todayGenerated = todayCompleted.reduce((n, d) => n + d.courierFeeMinor + d.tipMinor, 0);
  const earned = (done.data ?? []).filter((d) => d.status === "DELIVERED").reduce((n, d) => n + d.courierFeeMinor + d.tipMinor, 0);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: t.background }}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: t.text }]}>Perfil</Text>
        <Card>
          <Text style={[styles.name, { color: t.text }]}>{c.displayName}</Text>
          <Text style={{ color: t.muted }}>
            {VEHICLE_LABELS[c.vehicle]} · {c.phone}
            {email ? ` · ${email}` : ""}
          </Text>
        </Card>

        <View style={{ gap: space.sm }}>
          <Text style={[styles.section, { color: t.text }]}>Resumen de hoy</Text>
          <Card>
            {done.isPending ? (
              <Text style={{ color: t.muted }}>Cargando tus repartos de hoy…</Text>
            ) : done.isError ? (
              <Text style={{ color: t.danger }}>No pudimos cargar el resumen. Revisá tu conexión.</Text>
            ) : (
              <>
                <View style={styles.row}>
                  <Text style={{ color: t.text, fontWeight: "700" }}>Entregados</Text>
                  <Text style={{ color: t.text, fontWeight: "800" }}>{todayCompleted.length}</Text>
                </View>
                <View style={styles.row}>
                  <Text style={{ color: t.text, fontWeight: "700" }}>No entregados</Text>
                  <Text style={{ color: t.text, fontWeight: "800" }}>{todayFailed.length}</Text>
                </View>
                <View style={[styles.row, { marginTop: space.xs }]}>
                  <Text style={{ color: t.text, fontWeight: "700" }}>Generado</Text>
                  <Text style={{ color: t.success, fontWeight: "800" }}>{formatARS(todayGenerated)}</Text>
                </View>
                <Text style={{ color: t.muted, fontSize: 12 }}>Incluye tarifa y propinas de las entregas de hoy. El pago lo registra el comercio.</Text>
              </>
            )}
          </Card>
        </View>

        <Card>
          <Field
            label="Pago mínimo por envío ($)"
            value={minFeeValue}
            onChangeText={setMinFee}
            keyboardType="decimal-pad"
          />
          <Text style={{ color: t.muted, fontSize: 13 }}>No vas a ver ofertas que paguen menos que esto.</Text>
          {minFee !== null && (
            <Button
              label={save.isPending ? "Guardando…" : "Guardar"}
              disabled={save.isPending || !Number.isSafeInteger(parsed) || parsed < 0}
              onPress={() => save.mutate(parsed)}
            />
          )}
          {save.isError && <Text style={{ color: t.danger }}>No pudimos guardar. Revisá tu conexión.</Text>}
        </Card>

        {/* Comercios que te sumaron a su equipo (ADR 0052). Una API anterior no manda el campo. */}
        {(c.teams ?? []).length > 0 && (
          <Card>
            <Text style={{ color: t.text, fontWeight: "700" }}>Sos repartidor de {c.teams.map((m) => m.name).join(", ")}</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              Sus pedidos te llegan primero: durante 90 segundos nadie más los ve. Si no los tomás, siguen para todos.
            </Text>
          </Card>
        )}

        {ratings.data && ratings.data.count > 0 && (
          <>
            <Text style={[styles.section, { color: t.text }]}>Tu calificación</Text>
            <Card>
              {ratings.data.summary ? (
                <Text style={{ color: t.text }}>
                  <Text style={{ fontSize: 28, fontWeight: "800" }}>{ratings.data.summary.average.toLocaleString("es-AR")}</Text> de 5 ·{" "}
                  {ratings.data.summary.count} calificaciones de clientes y comercios
                </Text>
              ) : (
                <Text style={{ color: t.muted }}>
                  Te calificaron {ratings.data.count} {ratings.data.count === 1 ? "vez" : "veces"}. El promedio aparece con 5, para que no se sepa quién calificó.
                </Text>
              )}
              {ratings.data.comments.slice(0, 5).map((c, i) => (
                <Text key={i} style={{ color: t.text, fontSize: 14 }}>
                  <Text style={{ color: t.accent }}>{"★".repeat(c.stars)}</Text> «{c.comment}»
                </Text>
              ))}
            </Card>
          </>
        )}

        <Text style={[styles.section, { color: t.text }]}>Cuentas con comercios</Text>
        <Card>
          {(balances.data ?? []).length === 0 && <Text style={{ color: t.muted }}>Sin movimientos todavía.</Text>}
          {(balances.data ?? []).map((b) => (
            <View key={b.merchant.id} style={{ gap: 2 }}>
              <View style={styles.row}>
                <Text style={{ color: t.text, fontWeight: "700", flex: 1 }}>{b.merchant.name}</Text>
                <Text style={{ color: b.balanceMinor >= 0 ? t.success : t.danger, fontWeight: "800" }}>{formatARS(Math.abs(b.balanceMinor))}</Text>
              </View>
              <Text style={{ color: t.muted, fontSize: 13 }}>
                {b.balanceMinor > 0 ? "Te debe" : b.balanceMinor < 0 ? "Le debés (efectivo cobrado)" : "Están al día"}
              </Text>
            </View>
          ))}
          <Text style={{ color: t.muted, fontSize: 12 }}>
            Suma tus envíos y resta el efectivo que cobraste. Los pagos los registra el comercio.
          </Text>
        </Card>

        <Text style={[styles.section, { color: t.text }]}>Últimos repartos</Text>
        <Card>
          <Text style={{ color: t.text }}>
            Entregados: {(done.data ?? []).filter((d) => d.status === "DELIVERED").length} · te pagaron {formatARS(earned)}
          </Text>
          <Text style={{ color: t.muted, fontSize: 12 }}>Lo cobrás directo del comercio: Pedilo solo lo registra.</Text>
          {(done.data ?? []).map((d) => (
            <View key={d.id} style={{ gap: 4 }}>
              <View style={styles.row}>
                <Text style={{ color: t.text, flex: 1 }}>
                  {d.reference} · {d.pickup.name}
                  {d.status === "DELIVERY_FAILED" ? " · no se entregó" : ""}
                </Text>
                <Text style={{ color: t.muted }}>{d.deliveredAt ? dateFormat.format(new Date(d.deliveredAt)) : ""}</Text>
              </View>
              {/* Una API anterior a las calificaciones (ADR 0045) no manda el campo. */}
              {d.pickupRating && (d.pickupRating.stars !== null || d.pickupRating.ratableUntil !== null) && (
                <PickupRating deliveryId={d.id} merchantName={d.pickup.name} given={d.pickupRating.stars} />
              )}
            </View>
          ))}
          {done.data?.length === 0 && <Text style={{ color: t.muted }}>Todavía no hiciste repartos.</Text>}
        </Card>

        <Card>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontWeight: "700" }}>Compartir datos de uso</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>Nos ayuda a mejorar la app. Sin tu nombre, teléfono, direcciones ni ubicación GPS.</Text>
            </View>
            <Switch value={usage.sharing} disabled={!usage.preference.data || usage.save.isPending}
              onValueChange={(value) => usage.save.mutate(value)} accessibilityLabel="Compartir datos de uso"
              trackColor={{ true: t.accent, false: t.border }} />
          </View>
          {(usage.save.isError || usage.preference.isError) && <Text style={{ color: t.danger }}>No pudimos guardar o cargar tu preferencia. Revisá tu conexión.</Text>}
        </Card>
        {privacyPolicyUrl && (
          <>
            <Button label="Política de privacidad" variant="outline" onPress={() => void WebBrowser.openBrowserAsync(privacyPolicyUrl!)} />
            <Button label="Eliminar mi cuenta" variant="outline" onPress={() => void WebBrowser.openBrowserAsync(`${privacyPolicyUrl}#eliminar-cuenta`)} />
          </>
        )}
        <Button label="Cerrar sesión" variant="outline" onPress={() => void signOut()} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.md },
  title: { fontFamily: font.display, fontSize: 28, fontWeight: "800", letterSpacing: -0.4 },
  name: { fontSize: 20, fontWeight: "800" },
  section: { fontSize: 18, fontWeight: "800", marginTop: space.sm },
  row: { flexDirection: "row", gap: space.sm, justifyContent: "space-between" },
});
