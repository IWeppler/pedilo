import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Icon } from "@/components/icon";
import { MerchantRow } from "@/components/merchant-row";
import { Text } from "@/components/text";
import { ErrorState, Loading } from "@/components/ui";
import { useCustomerFavorites, useCityMerchants, useMerchantCategories, useToggleCustomerFavorite } from "@/lib/api";
import { useCity } from "@/lib/city";
import { font, radius, space, useTheme } from "@/lib/theme";

export default function FavoritesScreen() {
  const t = useTheme();
  const router = useRouter();
  const { city } = useCity();
  const favorites = useCustomerFavorites(true);
  const merchants = useCityMerchants(city?.slug ?? null, null);
  const categories = useMerchantCategories();
  const toggleFavorite = useToggleCustomerFavorite();

  const categoryById = useMemo(() => new Map((categories.data ?? []).map((category) => [category.id, category])), [categories.data]);
  const favoriteIds = new Set(favorites.data?.merchantIds ?? []);
  const favoriteMerchants = (merchants.data ?? []).filter((merchant) => favoriteIds.has(merchant.id));

  return (
    <SafeAreaView edges={["top"]} style={[styles.screen, { backgroundColor: t.background }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Volver" hitSlop={8} style={styles.back}>
          <Icon name="back" color={t.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">Favoritos</Text>
          <Text style={{ color: t.muted, fontSize: 14 }}>{city ? `Comercios en ${city.name}` : "Tus comercios guardados"}</Text>
        </View>
        <Icon name="heartFilled" size={24} color={t.accent} />
      </View>

      {!city ? (
        <View style={styles.empty}>
          <View style={[styles.emptyIcon, { backgroundColor: t.accentSoft }]}><Icon name="map" size={28} color={t.accent} /></View>
          <Text style={[styles.emptyTitle, { color: t.text }]}>Elegí una ciudad</Text>
          <Text style={{ color: t.muted, textAlign: "center", lineHeight: 21 }}>Así podemos mostrarte cuáles de tus comercios favoritos están disponibles.</Text>
          <Pressable onPress={() => router.push("/city")} accessibilityRole="button" style={[styles.cta, { backgroundColor: t.primary }]}>
            <Text style={{ color: t.primaryText, fontWeight: "700" }}>Elegir ciudad</Text>
          </Pressable>
        </View>
      ) : favorites.isPending || merchants.isPending ? (
        <View style={styles.state}><Loading /></View>
      ) : favorites.isError || merchants.isError ? (
        <View style={styles.state}>
          <ErrorState
            message="No pudimos cargar tus favoritos. Revisá tu conexión."
            onRetry={() => void Promise.all([favorites.refetch(), merchants.refetch()])}
          />
        </View>
      ) : favoriteMerchants.length === 0 ? (
        <View style={styles.empty}>
          <View style={[styles.emptyIcon, { backgroundColor: t.accentSoft }]}><Icon name="heart" size={30} color={t.accent} /></View>
          <Text style={[styles.emptyTitle, { color: t.text }]}>{favoriteIds.size ? "No están disponibles en esta ciudad" : "Guardá los comercios que te gustan"}</Text>
          <Text style={{ color: t.muted, textAlign: "center", lineHeight: 21 }}>
            {favoriteIds.size
              ? "Tus favoritos quedan guardados. Cambiá la ciudad para verlos cuando estén disponibles."
              : "Tocá el corazón de un comercio y lo vas a encontrar acá, también desde otros dispositivos."}
          </Text>
          {favoriteIds.size > 0 ? (
            <Pressable onPress={() => router.push("/city")} accessibilityRole="button" style={[styles.cta, { backgroundColor: t.surface }]}>
              <Icon name="map" size={18} color={t.text} /><Text style={{ color: t.text, fontWeight: "700" }}>Cambiar ciudad</Text>
            </Pressable>
          ) : (
            <Pressable onPress={() => router.back()} accessibilityRole="button" style={[styles.cta, { backgroundColor: t.primary }]}>
              <Text style={{ color: t.primaryText, fontWeight: "700" }}>Explorar comercios</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list}>
          {favoriteMerchants.map((merchant) => (
            <MerchantRow
              key={merchant.id}
              merchant={merchant}
              categorySlug={categoryById.get(merchant.categoryId)?.slug}
              categoryName={categoryById.get(merchant.categoryId)?.name}
              favorite
              favoritePending={toggleFavorite.isPending && toggleFavorite.variables?.merchantId === merchant.id}
              onToggleFavorite={() => toggleFavorite.mutate({ merchantId: merchant.id, favorite: false })}
              onPress={() => router.push({ pathname: "/merchant/[slug]", params: { slug: merchant.slug } })}
            />
          ))}
          {toggleFavorite.isError && <Text accessibilityRole="alert" style={{ color: t.danger }}>No pudimos actualizar tus favoritos. Probá de nuevo.</Text>}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  back: { width: 42, height: 42, alignItems: "center", justifyContent: "center", borderRadius: radius.pill },
  title: { fontFamily: font.display, fontSize: 26, fontWeight: "800", letterSpacing: -0.4 },
  state: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, padding: space.xl },
  emptyIcon: { width: 68, height: 68, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  emptyTitle: { fontFamily: font.display, fontSize: 21, fontWeight: "800", textAlign: "center" },
  cta: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: space.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm, marginTop: space.sm },
  list: { paddingHorizontal: space.lg, paddingBottom: space.xl },
});
