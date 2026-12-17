import type { CityMerchant } from "@pedilo/api-client";
import { Pressable, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "@/components/icon";
import { RubroArt } from "@/components/rubro-art";
import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { closedLabel, etaLabel } from "@/lib/merchant-labels";
import { formatARSWhole } from "@pedilo/domain";
import { radius, space, type Theme, useTheme } from "@/lib/theme";

const PRICE_LABEL: Record<1 | 2 | 3, string> = { 1: "$", 2: "$$", 3: "$$$" };

function deliveryText(merchant: CityMerchant): string | null {
  if (!merchant.acceptsDelivery) return null;
  return merchant.minDeliveryFeeMinor === 0 ? "Envío gratis" : `Envío ${formatARSWhole(merchant.minDeliveryFeeMinor ?? 0)}`;
}

/** Fila compartida por el inicio y la lista de favoritos. */
export function MerchantRow({
  merchant: m,
  categorySlug,
  categoryName,
  favorite,
  favoritePending = false,
  onPress,
  onToggleFavorite,
}: {
  merchant: CityMerchant;
  categorySlug: string | undefined;
  categoryName: string | undefined;
  favorite: boolean;
  favoritePending?: boolean;
  onPress: () => void;
  onToggleFavorite: () => void;
}) {
  const t = useTheme();
  const delivery = deliveryText(m);
  const eta = etaLabel(m);
  const closed = m.openNow ? null : closedLabel(m);

  return (
    <View style={styles.merchant}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={[m.displayName, m.isNew ? "nuevo en Voyya" : null, m.openNow && m.delayMinutes != null ? "con demora" : null, m.openNow ? eta ?? "abierto" : closed].filter(Boolean).join(", ")}
        style={({ pressed }) => [styles.main, { opacity: pressed ? 0.65 : 1 }]}
      >
        <View style={[styles.logo, { backgroundColor: t.surface }]}>
          <Photo
            small
            url={m.logoUrl}
            style={[StyleSheet.absoluteFill, { opacity: m.openNow ? 1 : 0.5 }]}
            fallback={<RubroArt slug={categorySlug} size={44} dim={!m.openNow} />}
          />
        </View>
        <View style={styles.body}>
          <View style={styles.top}>
            <Text style={[styles.name, { color: t.text }]} numberOfLines={1}>{m.displayName}</Text>
            {m.openNow && m.delayMinutes != null && <Tag text="Con demora" t={t} accent />}
            {m.offer && <Tag text={m.offer.label} t={t} solid />}
            {m.isNew && <Tag text="Nuevo" t={t} brand />}
            {m.homemade && <Tag text="Hecho en casa" t={t} brand />}
            {m.scheduledOnly && <Tag text="Solo programados" t={t} />}
          </View>
          <Text style={[styles.meta, { color: t.muted }]} numberOfLines={1}>
            {m.rating && (
              <Text style={{ color: t.text, fontWeight: "700" }}>
                <Text style={{ color: t.accent }}>★</Text> {m.rating.average.toLocaleString("es-AR", { minimumFractionDigits: 1 })} ({m.rating.count}){"  "}
              </Text>
            )}
            {[categoryName, m.priceLevel ? PRICE_LABEL[m.priceLevel] : null].filter(Boolean).join("  ")}
          </Text>
          {closed ? (
            <Text style={[styles.closed, { color: m.schedulingEnabled ? t.text : t.muted }]} numberOfLines={1}>{closed}</Text>
          ) : (
            <View style={styles.info}>
              {eta && <InfoBit icon="clock" label={eta} t={t} strong />}
              {delivery && <InfoBit icon="delivery" label={delivery} t={t} />}
              {m.acceptsPickup && <InfoBit icon="pickup" label="Retiro" t={t} />}
            </View>
          )}
        </View>
      </Pressable>
      <Pressable
        onPress={onToggleFavorite}
        disabled={favoritePending}
        accessibilityRole="button"
        accessibilityLabel={favorite ? `Quitar ${m.displayName} de favoritos` : `Guardar ${m.displayName} en favoritos`}
        accessibilityState={{ selected: favorite, disabled: favoritePending }}
        hitSlop={8}
        style={({ pressed }) => [styles.favorite, { backgroundColor: favorite ? t.accentSoft : t.surface, opacity: pressed || favoritePending ? 0.65 : 1 }]}
      >
        <Icon name={favorite ? "heartFilled" : "heart"} size={21} color={favorite ? t.accent : t.muted} />
      </Pressable>
    </View>
  );
}

/** `brand`: sello en aqua («Nuevo»); `accent`: aviso en coral; `solid`: la oferta. */
function Tag({ text, t, accent, solid, brand }: { text: string; t: Theme; accent?: boolean; solid?: boolean; brand?: boolean }) {
  return (
    <View style={[styles.tag, { backgroundColor: solid ? t.accent : brand ? t.brandSoft : t.accentSoft }]}>
      <Text style={[styles.tagText, { color: solid ? t.accentText : brand ? t.brandInk : accent ? t.accent : t.text }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

function InfoBit({ icon, label, t, strong }: { icon: IconName; label: string; t: Theme; strong?: boolean }) {
  return (
    <View style={styles.infoBit}>
      <Icon name={icon} size={14} color={strong ? t.text : t.muted} />
      <Text style={[styles.infoText, { color: strong ? t.text : t.muted, fontWeight: strong ? "700" : "400" }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  merchant: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.md },
  main: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.md },
  logo: { width: 64, height: 64, borderRadius: radius.md, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  body: { flex: 1, gap: 3 },
  top: { flexDirection: "row", alignItems: "center", gap: space.sm },
  name: { flex: 1, fontSize: 16, fontWeight: "700" },
  meta: { fontSize: 13 },
  tag: { borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2, maxWidth: 86 },
  tagText: { fontSize: 12, fontWeight: "700" },
  info: { flexDirection: "row", flexWrap: "wrap", gap: space.md, marginTop: 2 },
  closed: { fontSize: 13, fontWeight: "600", marginTop: 2 },
  infoBit: { flexDirection: "row", alignItems: "center", gap: 4 },
  infoText: { fontSize: 13 },
  favorite: { width: 42, height: 42, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
});
