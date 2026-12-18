import type { CityMerchant } from "@pedilo/api-client";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "@/components/icon";
import { Photo } from "@/components/photo";
import { Text } from "@/components/text";
import { etaLabel } from "@/lib/merchant-labels";
import { font, radius, space, useTheme } from "@/lib/theme";

/** Menos que esto y la fila se ve vacía: la sección no se muestra. */
export const SHELF_MIN = 3;

/**
 * Fila de comercios del inicio (ADR 0073): «Comercios destacados», «Envío gratis», «Hecho en casa»,
 * «Nuevos en Voyya».
 * La portada manda; abajo el nombre y una sola línea con lo que hace distinta a la sección.
 */
export function MerchantShelf({
  title,
  lede,
  merchants,
  icon,
  note,
  onOpen,
  min = SHELF_MIN,
  sponsored = false,
}: {
  title: string;
  lede: string;
  merchants: CityMerchant[];
  icon: IconName;
  /** Lo que dice la sección de cada comercio, debajo del nombre. */
  note: (m: CityMerchant) => string | null;
  onOpen: (slug: string) => void;
  /** Cuántos tiene que haber para mostrarla. Los destacados se muestran aunque sea uno. */
  min?: number;
  /** Lugar pago: cada tarjeta lleva «Publicidad», como los banners (ADR 0073). */
  sponsored?: boolean;
}) {
  const t = useTheme();
  if (merchants.length < min) return null;
  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
          {title}
        </Text>
        <Text style={[styles.lede, { color: t.muted }]}>{lede}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} decelerationRate="fast">
        {merchants.map((m) => {
          const line = [note(m), etaLabel(m)].filter(Boolean).join(", ");
          return (
            <Pressable
              key={m.id}
              onPress={() => onOpen(m.slug)}
              accessibilityRole="button"
              accessibilityLabel={`${sponsored ? "Publicidad: " : ""}${m.displayName}${line ? `. ${line}` : ""}`}
              style={({ pressed }) => [styles.card, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}
            >
              <View style={[styles.cover, { backgroundColor: t.surface }]}>
                <Photo small url={m.coverUrl ?? m.logoUrl} style={StyleSheet.absoluteFill} fallback={<Icon name={icon} size={30} color={t.muted} />} />
                {sponsored && (
                  <View style={styles.sponsored}>
                    <Text style={styles.sponsoredText}>Publicidad</Text>
                  </View>
                )}
                {m.coverUrl && m.logoUrl && (
                  <View style={[styles.logo, { backgroundColor: t.surface, borderColor: t.background }]}>
                    <Photo small url={m.logoUrl} style={StyleSheet.absoluteFill} />
                  </View>
                )}
              </View>
              <Text style={[styles.name, { color: t.text }]} numberOfLines={1}>
                {m.displayName}
              </Text>
              {line ? (
                <Text style={[styles.note, { color: t.muted }]} numberOfLines={1}>
                  {line}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const CARD = 196;

const styles = StyleSheet.create({
  sponsored: { position: "absolute", top: space.sm, left: space.sm, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  sponsoredText: { color: "#fff", fontSize: 11, fontWeight: "600" },
  section: { marginTop: space.xl, gap: space.md },
  header: { paddingHorizontal: space.lg, gap: 2 },
  title: { fontFamily: font.display, fontSize: 21, fontWeight: "700", letterSpacing: -0.3 },
  lede: { fontSize: 14 },
  row: { gap: space.md, paddingHorizontal: space.lg },
  card: { width: CARD, gap: 4 },
  cover: { width: CARD, height: 112, borderRadius: radius.md, overflow: "hidden", alignItems: "center", justifyContent: "center", marginBottom: space.xs },
  logo: { position: "absolute", left: space.sm, bottom: space.sm, width: 36, height: 36, borderRadius: radius.pill, overflow: "hidden", borderWidth: 2 },
  name: { fontSize: 16, fontWeight: "700" },
  note: { fontSize: 13 },
});
