import { type CityMerchant, type HomeMoment } from "@pedilo/api-client";
import { addressTitle, formatARSWhole, isOrderFinal, normalizeSearch, rankSearchResults } from "@pedilo/domain";
import { Redirect, useRouter } from "expo-router";
import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { BannerCarousel } from "@/components/banner-carousel";
import { BottomSheet } from "@/components/bottom-sheet";
import { foodTypeEmoji, foodTypeIllustration, Icon, type IconName, rubroEmoji, rubroIllustration } from "@/components/icon";
import { MerchantShelf } from "@/components/merchant-shelf";
import { OfferRow } from "@/components/offer-row";
import { illustrations } from "@pedilo/illustrations";
import { RubroArt } from "@/components/rubro-art";
import { Photo } from "@/components/photo";
import { Text, TextInput } from "@/components/text";
import { MerchantListSkeleton } from "@/components/skeleton";
import { Button, ErrorState } from "@/components/ui";
import { useAccount, useRequireAccount } from "@/lib/account";
import { trackCampaign, useAccountOrders, useCityBanners, useCityDishes, useCityMerchants, useCityMoment, useCityOffers, useCityPopularProducts, useCustomerFavorites, useHomeCategories, useMerchantCategories, useToggleCustomerFavorite } from "@/lib/api";
import { useDeliveryAddress } from "@/lib/addresses";
import { rememberSource } from "@/lib/attribution";
import { useCity } from "@/lib/city";
import { markLaunchReady } from "@/lib/launch";
import { closedLabel, etaLabel, etaSortKey } from "@/lib/merchant-labels";
import { useReorder } from "@/lib/reorder";
import { font, radius, space, type Theme, useColorSchemeName, useTheme } from "@/lib/theme";

// ---------------------------------------------------------------------------
// Orden y filtros de la lista de comercios (ADR 0028)
// ---------------------------------------------------------------------------

type SortId = "suggested" | "rating" | "fastest" | "cheapDelivery" | "cheapest";
/**
 * Formas de ordenar con datos que existen. «Más rápidos» aparece cuando algún comercio cargó su
 * tiempo de preparación (ADR 0029); «Mejor puntuados», cuando haya calificaciones. No se muestran
 * opciones que no hacen nada.
 */
const ALL_SORTS: { id: SortId; label: string }[] = [
  { id: "suggested", label: "Sugeridos" },
  { id: "rating", label: "Mejor puntuados" },
  { id: "fastest", label: "Más rápidos" },
  { id: "cheapDelivery", label: "Envío más barato" },
  { id: "cheapest", label: "Más económicos" },
];
const PRICE_LABEL: Record<1 | 2 | 3, string> = { 1: "$", 2: "$$", 3: "$$$" };
const PRICE_HINT: Record<1 | 2 | 3, string> = { 1: "Económico", 2: "Intermedio", 3: "Para darse un gusto" };

type Toggle = "deals" | "topRated" | "open" | "freeDelivery" | "pickup";
const TOGGLES: { id: Toggle; label: string; test: (m: CityMerchant) => boolean }[] = [
  { id: "deals", label: "Descuentos", test: (m) => m.offer !== null },
  { id: "topRated", label: "4,5 o más", test: (m) => (m.rating?.average ?? 0) >= 4.5 },
  { id: "open", label: "Abiertos", test: (m) => m.openNow },
  { id: "freeDelivery", label: "Envío gratis", test: (m) => m.acceptsDelivery && m.minDeliveryFeeMinor === 0 },
  { id: "pickup", label: "Retiro", test: (m) => m.acceptsPickup },
];

const COMPLETED = new Set(["DELIVERED", "PICKED_UP"]);

const HOME_RUBROS: Partial<Record<string, { label: string; illustration?: number }>> = {
  gastronomia: { label: "Comida", illustration: illustrations["comida-hamburguesa"] },
  heladerias: { label: "Postres", illustration: illustrations.postres },
  panaderias: { label: "Panadería" },
  kioscos: { label: "Kiosco" },
  bebidas: { label: "Bebidas", illustration: illustrations["bebidas-vaso"] },
  supermercados: { label: "Súper", illustration: illustrations.super },
};

/**
 * Inicio: dirección y avisos, búsqueda, «¿Qué tenés ganas de pedir?», «Volver a pedir», «Platos para
 * probar» (lo que abre el apetito, con fotos) y una sola lista de comercios con orden y filtros.
 * Las secciones sin datos no se muestran.
 */
export default function HomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const { city, ready } = useCity();
  const { repeatOrder, reorderingId, canReorder } = useReorder();
  const { width: windowWidth } = useWindowDimensions();

  // Lo elegido en «¿Qué tenés ganas de pedir?»: un tipo de comida (ADR 0027) o un rubro. Uno a la vez.
  const homeCategories = useHomeCategories();
  const [selectedPick, setPick] = useState<{ kind: "food" | "rubro"; id: string } | null>(null);
  const pick = selectedPick && (!homeCategories.data || homeCategories.data.some((category) => category.id === selectedPick.id)) ? selectedPick : null;
  const foodTypeId = pick?.kind === "food" ? pick.id : null;
  const selectedRubro = pick?.kind === "rubro" ? homeCategories.data?.find((c) => c.id === pick.id) : undefined;
  const postres = selectedRubro?.slug === "heladerias";
  const rubroId = pick?.kind === "rubro" && !postres ? pick.id : null;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortId>("suggested");
  const [localType, setLocalType] = useState<string | null>(null);
  const [price, setPrice] = useState<1 | 2 | 3 | null>(null);
  const [toggles, setToggles] = useState<Set<Toggle>>(new Set());
  const [sheet, setSheet] = useState<"sort" | "localType" | "price" | null>(null);

  const categories = useMerchantCategories();
  const merchants = useCityMerchants(city?.slug ?? null, foodTypeId, rubroId, postres ? "postres" : undefined);
  const dishes = useCityDishes(city?.slug ?? null);
  const popularProducts = useCityPopularProducts(city?.slug ?? null);
  const exploreDishes = useMemo(() => {
    const popular = new Set((popularProducts.data ?? []).map((product) => product.productId));
    return (dishes.data ?? []).filter((dish) => !popular.has(dish.productId));
  }, [dishes.data, popularProducts.data]);
  const offers = useCityOffers(city?.slug ?? null);
  const banners = useCityBanners(city?.slug ?? null);
  const moment = useCityMoment(city?.slug ?? null);
  const { registered } = useAccount();
  const requireAccount = useRequireAccount();
  const accountOrders = useAccountOrders(registered);
  const customerFavorites = useCustomerFavorites(registered);
  const toggleFavorite = useToggleCustomerFavorite();
  const favoriteIds = new Set(customerFavorites.data?.merchantIds ?? []);
  const { selected: address } = useDeliveryAddress();

  const categoryById = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c])), [categories.data]);
  const activeOrders = (accountOrders.data ?? []).filter((o) => !isOrderFinal(o.status)).length;
  // Último pedido entregado de cada comercio, para «Volver a pedir».
  const reorders = useMemo(() => {
    const seen = new Set<string>();
    return (accountOrders.data ?? []).filter((o) => COMPLETED.has(o.status) && !seen.has(o.merchantSlug) && seen.add(o.merchantSlug)).slice(0, 8);
  }, [accountOrders.data]);

  const searching = normalizeSearch(query).length > 0;
  const filtersActive = sort !== "suggested" || localType !== null || price !== null || toggles.size > 0;
  const results = useMemo(() => {
    const list = rankSearchResults((merchants.data ?? []).filter(
      (m) =>
        (!localType || m.categoryId === localType) &&
        (!price || m.priceLevel === price) &&
        TOGGLES.every((tg) => !toggles.has(tg.id) || tg.test(m)),
    ), query, (merchant) => merchant.displayName);
    if (sort === "rating") {
      return [...list].sort((a, b) => (b.rating?.average ?? 0) - (a.rating?.average ?? 0) || (b.rating?.count ?? 0) - (a.rating?.count ?? 0));
    }
    if (sort === "fastest") {
      return [...list].sort((a, b) => Number(b.openNow) - Number(a.openNow) || etaSortKey(a) - etaSortKey(b));
    }
    if (sort === "cheapDelivery") {
      const fee = (m: CityMerchant) => (m.acceptsDelivery ? (m.minDeliveryFeeMinor ?? 0) : Number.MAX_SAFE_INTEGER);
      return [...list].sort((a, b) => Number(b.openNow) - Number(a.openNow) || fee(a) - fee(b));
    }
    if (sort === "cheapest") {
      return [...list].sort((a, b) => Number(b.openNow) - Number(a.openNow) || (a.priceLevel ?? 4) - (b.priceLevel ?? 4));
    }
    // Sugeridos: abiertos primero (lo resuelve la API). Sin búsqueda, los destacados pagos van
    // arriba, con «Publicidad» (ADR 0073); la API ya deja afuera a los cerrados.
    if (searching) return list;
    const rank = (m: CityMerchant) => m.featuredRank ?? Number.MAX_SAFE_INTEGER;
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [merchants.data, query, localType, price, toggles, sort, searching]);

  // Con comercios y categorías en pantalla (o su error), la entrada de marca ya puede irse.
  const firstContent = city !== null && !merchants.isPending && !homeCategories.isPending;
  useEffect(() => {
    if (firstContent) markLaunchReady();
  }, [firstContent]);

  if (!ready) return <View style={{ flex: 1, backgroundColor: t.background }} />;
  if (!city) return <Redirect href="/city" />;

  const openMerchant = (slug: string) => router.push({ pathname: "/merchant/[slug]", params: { slug } });
  // Filas del inicio (ADR 0073): solo comercios abiertos, para no mostrar algo que no se puede pedir.
  const openMerchants = (merchants.data ?? []).filter((m) => m.openNow);
  const freeDelivery = openMerchants.filter((m) => m.acceptsDelivery && (m.freeDelivery || m.minDeliveryFeeMinor === 0));
  const homemade = openMerchants.filter((m) => m.homemade);
  const newcomers = openMerchants.filter((m) => m.isNew);
  // Destacados pagos (ADR 0073), en su orden: ya van arriba en la lista, y ahora también en el inicio.
  const featured = openMerchants.filter((m) => m.featuredRank != null).sort((a, b) => a.featuredRank! - b.featuredRank!);
  const dishWidth = Math.min(Math.floor((windowWidth - space.lg * 2 - space.md) / 2), 220);
  const foodTypeName = postres ? "Postres" : foodTypeId ? homeCategories.data?.find((c) => c.id === foodTypeId)?.name : undefined;
  const rubroName = selectedRubro ? HOME_RUBROS[selectedRubro.slug]?.label ?? selectedRubro.name : undefined;
  const choices = (homeCategories.data ?? []).map((c) => c.kind === "PRODUCT"
    ? { kind: "food" as const, id: c.id, label: c.name, emoji: foodTypeEmoji(c.slug), illustration: foodTypeIllustration(c.slug) }
    : {
      kind: "rubro" as const,
      id: c.id,
      label: HOME_RUBROS[c.slug]?.label ?? c.name,
      emoji: rubroEmoji(c.slug),
      illustration: HOME_RUBROS[c.slug]?.illustration ?? rubroIllustration(c.slug),
    });
  const togglePick = (kind: "food" | "rubro", id: string) => setPick((cur) => (cur?.kind === kind && cur.id === id ? null : { kind, id }));
  const toggle = (id: Toggle) =>
    setToggles((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const clearFilters = () => {
    setSort("suggested");
    setLocalType(null);
    setPrice(null);
    setToggles(new Set());
  };
  const browsing = !searching && pick === null;
  // Solo opciones que hacen algo: «Más rápidos» con tiempos cargados; las de calificación con alguna pública.
  const anyRated = (merchants.data ?? []).some((m) => m.rating !== null);
  const sorts = ALL_SORTS.filter(
    (s) => (s.id !== "fastest" || (merchants.data ?? []).some((m) => m.prepMinutes != null)) && (s.id !== "rating" || anyRated),
  );
  const toggles_ = TOGGLES.filter((tg) => tg.id !== "topRated" || anyRated);
  // Pedido terminado sin calificar (el más reciente), para el aviso del inicio.
  const toRate = (accountOrders.data ?? []).find((o) => o.ratableUntil !== null);
  const listTitle = searching ? "Resultados" : (foodTypeName ?? rubroName ?? "Comercios");

  return (
    // La franja de la barra de estado lleva el aqua de arriba del velo: quieta, el velo se une sin corte.
    <SafeAreaView edges={["top"]} style={[styles.screen, { backgroundColor: t.brandSoft }]}>
      <ScrollView
        style={{ backgroundColor: t.background }}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={merchants.isRefetching}
            onRefresh={() => void Promise.all([merchants.refetch(), homeCategories.refetch(), dishes.refetch(), popularProducts.refetch(), accountOrders.refetch(), banners.refetch(), customerFavorites.refetch()])}
            tintColor={t.primary}
          />
        }
      >
        {/* Velo de la marca detrás de la dirección, los avisos y el buscador: aqua arriba que se funde con el fondo. */}
        <View pointerEvents="none" style={styles.wash}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="home-wash" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={t.brandSoft} stopOpacity={1} />
                <Stop offset="0.55" stopColor={t.brandSoft} stopOpacity={0.55} />
                <Stop offset="1" stopColor={t.brandSoft} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#home-wash)" />
          </Svg>
        </View>

        {/* Encabezado: dónde entregamos + avisos */}
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={address ? `Pedís desde ${addressTitle(address)}: ${address.line}. Cambiar` : `Ciudad: ${city.name}. Elegí desde dónde pedís`}
            onPress={() => router.push("/address")}
            hitSlop={8}
            style={styles.where}
          >
            <Text style={[styles.whereText, { color: t.text }]} numberOfLines={1}>
              {address ? `${addressTitle(address)} · ${address.line}` : city.name}
            </Text>
            <Icon name="chevronDown" size={18} color={t.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={activeOrders > 0 ? `Avisos: ${activeOrders} pedido${activeOrders === 1 ? "" : "s"} en curso` : "Avisos"}
            onPress={() => router.push("/notifications")}
            hitSlop={8}
            style={({ pressed }) => [styles.bell, { backgroundColor: t.background, borderColor: t.border, opacity: pressed ? 0.7 : 1 }]}
          >
            <Icon name="bell" size={22} color={t.text} />
            {activeOrders > 0 && <View style={[styles.bellDot, { backgroundColor: t.accent, borderColor: t.background }]} />}
          </Pressable>
        </View>

        {/* Búsqueda */}
        <View style={[styles.search, { backgroundColor: t.background, borderColor: t.border }]}>
          <Icon name="search" size={20} color={t.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Buscar comercios"
            placeholderTextColor={t.muted}
            accessibilityLabel="Buscar comercios"
            style={[styles.searchInput, { color: t.text }]}
            clearButtonMode="while-editing"
            returnKeyType="search"
          />
        </View>

        {/* Tipos de comida y rubros, en una sola fila */}
          <>
            {/* Sin título: es una fila permanente y la ilustración ya dice qué es (menos alto, más inicio a la vista). */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, styles.categories]} accessibilityLabel="Categorías">
              <FoodTypePill label="Todo" emoji="🍽️" illustration={illustrations.todo} selected={pick === null} onPress={() => setPick(null)} />
              {choices.map((c) => (
                <FoodTypePill
                  key={`${c.kind}-${c.id}`}
                  label={c.label}
                  emoji={c.emoji}
                  illustration={c.illustration}
                  selected={pick?.kind === c.kind && pick.id === c.id}
                  onPress={() => togglePick(c.kind, c.id)}
                />
              ))}
            </ScrollView>
          </>

        {/* La campaña del momento (ADR 0104): lo que pasa en el pueblo, arriba de todo. */}
        {browsing && moment.data?.kind === "CAMPAIGN" && <MomentSection moment={moment.data} dishWidth={dishWidth} />}

        {/* Banners de los comercios (ADR 0048), con la etiqueta «Publicidad» */}
        {browsing && (banners.data?.length ?? 0) > 0 && <BannerCarousel banners={banners.data!} onOpen={openMerchant} />}

        {/* Ofertas de los comercios (ADR 0030): arriba, para que se vean */}
        {browsing && (offers.data?.length ?? 0) > 0 && <OfferRow offers={offers.data!} onOpen={openMerchant} />}

        {/* Sin campaña: la colección de la hora («¿Qué almorzamos hoy?»). */}
        {browsing && moment.data?.kind === "DAYPART" && <MomentSection moment={moment.data} dishWidth={dishWidth} />}

        {browsing && (
          <MerchantShelf
            title="Comercios destacados"
            lede="Los que eligieron aparecer primero."
            merchants={featured}
            icon="store"
            min={1}
            sponsored
            note={(m) => categoryById.get(m.categoryId)?.name ?? null}
            onOpen={openMerchant}
          />
        )}

        {/* ¿Cómo estuvo? Un pedido terminado sin calificar (ADR 0031) */}
        {browsing && toRate && (
          <View style={[styles.rateNudge, { backgroundColor: t.surface }]}>
            <Text style={[styles.rateNudgeTitle, { color: t.text }]} numberOfLines={1}>
              ¿Cómo estuvo tu pedido de {toRate.merchantName}?
            </Text>
            <View style={styles.rateNudgeStars} accessibilityRole="radiogroup" accessibilityLabel="Calificar de 1 a 5 estrellas">
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable
                  key={n}
                  accessibilityRole="radio"
                  accessibilityLabel={`${n} ${n === 1 ? "estrella" : "estrellas"}`}
                  onPress={() => router.push({ pathname: "/order/[id]", params: { id: toRate.id, rate: String(n) } })}
                  hitSlop={4}
                >
                  <Text style={[styles.rateNudgeStar, { color: t.border }]}>★</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* Volver a pedir: solo si ya pidió */}
        {browsing && reorders.length > 0 && (
          <>
            <SectionHeader title="Volver a pedir" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
              {reorders.map((o) => (
                <ReorderCard
                  key={o.id}
                  merchantName={o.merchantName}
                  items={o.itemsSummary}
                  loading={reorderingId === o.id}
                  disabled={!canReorder}
                  onPress={() => repeatOrder(o)}
                />
              ))}
            </ScrollView>
          </>
        )}

        {browsing && (
          <MerchantShelf
            title="Envío gratis"
            lede="Abiertos ahora, sin pagar el envío."
            merchants={freeDelivery}
            icon="delivery"
            note={() => "Envío gratis"}
            onOpen={openMerchant}
          />
        )}

        {browsing && (popularProducts.data?.length ?? 0) > 0 && (
          <>
            <SectionHeader title="Lo más pedido" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} decelerationRate="fast">
              {popularProducts.data!.map((product) => (
                <DishCard key={product.productId} width={dishWidth} name={product.name} imageUrl={product.imageUrl}
                  priceMinor={product.fromPriceMinor} merchantName={product.merchant.name} open={product.merchant.openNow}
                  onPress={() => router.push({ pathname: "/product/[slug]/[productId]", params: { slug: product.merchant.slug, productId: product.productId, then: "merchant" } })} />
              ))}
            </ScrollView>
          </>
        )}

        {browsing && (
          <MerchantShelf
            title="Hecho en casa"
            lede="Emprendedores de la ciudad que cocinan en su casa."
            merchants={homemade}
            icon="handmade"
            note={(m) => categoryById.get(m.categoryId)?.name ?? null}
            onOpen={openMerchant}
          />
        )}

        {/* Platos para probar: sin repetir los productos destacados por pedidos. */}
        {browsing && exploreDishes.length > 0 && (
          <>
            <SectionHeader title="Platos para probar" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} decelerationRate="fast">
              {exploreDishes.map((d) => (
                <DishCard
                  key={d.productId}
                  width={dishWidth}
                  name={d.name}
                  imageUrl={d.imageUrl}
                  priceMinor={d.fromPriceMinor}
                  merchantName={d.merchant.name}
                  open={d.merchant.openNow}
                  onPress={() => router.push({ pathname: "/product/[slug]/[productId]", params: { slug: d.merchant.slug, productId: d.productId, then: "merchant" } })}
                />
              ))}
            </ScrollView>
          </>
        )}

        {browsing && (
          <MerchantShelf
            title="Nuevos en Voyya"
            lede="Llegaron estos días."
            merchants={newcomers}
            icon="store"
            note={(m) => categoryById.get(m.categoryId)?.name ?? null}
            onOpen={openMerchant}
          />
        )}

        {/* Comercios: una sola lista, con orden y filtros en una fila deslizable */}
        <SectionHeader title={listTitle} />
        {toggleFavorite.isError && <Text accessibilityRole="alert" style={{ color: t.danger, marginHorizontal: space.lg }}>No pudimos actualizar tus favoritos. Probá de nuevo.</Text>}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {filtersActive && <FilterChip label="Limpiar" icon="close" onPress={clearFilters} />}
          {TOGGLES.filter((tg) => tg.id === "freeDelivery" || tg.id === "pickup").map((tg) => (
            <FilterChip key={tg.id} label={tg.label} selected={toggles.has(tg.id)} onPress={() => toggle(tg.id)} />
          ))}
          <FilterChip label={(sorts.find((s) => s.id === sort) ?? sorts[0]!).label} icon="filter" selected={sort !== "suggested"} dropdown onPress={() => setSheet("sort")} />
          <FilterChip
            label={localType ? (categoryById.get(localType)?.name ?? "Tipo de local") : "Tipo de local"}
            selected={localType !== null}
            dropdown
            onPress={() => setSheet("localType")}
          />
          <FilterChip label={price ? PRICE_LABEL[price] : "Precio"} selected={price !== null} dropdown onPress={() => setSheet("price")} />
          {toggles_.filter((tg) => tg.id !== "freeDelivery" && tg.id !== "pickup").map((tg) => (
            <FilterChip key={tg.id} label={tg.label} selected={toggles.has(tg.id)} onPress={() => toggle(tg.id)} />
          ))}
        </ScrollView>

        {merchants.isPending ? (
          <View style={styles.state}>
            <MerchantListSkeleton />
          </View>
        ) : merchants.isError ? (
          <View style={styles.state}>
            <ErrorState message="No pudimos cargar los comercios. Revisá tu conexión." onRetry={() => void merchants.refetch()} />
          </View>
        ) : (
          <View style={styles.list}>
            {results.length === 0 ? (
              <EmptyResults
                t={t}
                message={
                  searching
                    ? `No hay comercios que coincidan con «${query.trim()}».`
                    : filtersActive
                      ? "Ningún comercio cumple esos filtros ahora."
                      : foodTypeName
                        ? `Todavía nadie vende ${foodTypeName.toLowerCase()} en ${city.name}. Probá con otra opción.`
                        : rubroName
                          ? `Todavía no hay comercios de ${rubroName.toLowerCase()} en ${city.name}.`
                          : `Todavía no hay comercios en ${city.name}.`
                }
                onClear={
                  searching || filtersActive
                    ? () => {
                        setQuery("");
                        clearFilters();
                      }
                    : undefined
                }
              />
            ) : (
              results.map((m) => (
                <MerchantRow
                  key={m.id}
                  merchant={m}
                  categorySlug={categoryById.get(m.categoryId)?.slug}
                  categoryName={categoryById.get(m.categoryId)?.name}
                  sponsored={!searching && sort === "suggested" && m.featuredRank != null}
                  favorite={favoriteIds.has(m.id)}
                  favoritePending={toggleFavorite.isPending && toggleFavorite.variables?.merchantId === m.id}
                  onToggleFavorite={() => {
                    if (requireAccount("favorite")) toggleFavorite.mutate({ merchantId: m.id, favorite: !favoriteIds.has(m.id) });
                  }}
                  onPress={() => openMerchant(m.slug)}
                />
              ))
            )}
          </View>
        )}
      </ScrollView>

      <OptionSheet
        visible={sheet === "sort"}
        title="Ordenar por"
        options={sorts.map((s) => ({ id: s.id, label: s.label }))}
        selected={sort}
        onSelect={(id) => setSort((id as SortId | null) ?? "suggested")}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === "localType"}
        title="Tipo de local"
        options={[{ id: null, label: "Todos" }, ...(categories.data ?? []).map((c) => ({ id: c.id, label: c.name }))]}
        selected={localType}
        onSelect={setLocalType}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === "price"}
        title="Rango de precio"
        options={[
          { id: null, label: "Todos" },
          ...([1, 2, 3] as const).map((p) => ({ id: String(p), label: PRICE_LABEL[p], hint: PRICE_HINT[p] })),
        ]}
        selected={price ? String(price) : null}
        onSelect={(id) => setPrice(id ? (Number(id) as 1 | 2 | 3) : null)}
        onClose={() => setSheet(null)}
      />
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Piezas de la pantalla
// ---------------------------------------------------------------------------

/**
 * Campaña o colección de la hora (ADR 0104): imagen opcional 2:1, título, bajada y dos platos
 * enteros por fila. En una campaña, cada toque queda como origen del pedido y cuenta en sus números.
 */
function MomentSection({ moment, dishWidth }: { moment: HomeMoment; dishWidth: number }) {
  const t = useTheme();
  const router = useRouter();
  const campaignId = moment.campaignId;
  useEffect(() => {
    if (campaignId) trackCampaign(campaignId, "impression");
  }, [campaignId]);
  const touch = (merchantSlug: string) => {
    if (!campaignId) return;
    trackCampaign(campaignId, "click");
    rememberSource("CAMPAIGN", campaignId, merchantSlug);
  };
  const lede = [moment.subtitle, moment.sponsorName && `Con ${moment.sponsorName}`].filter(Boolean).join(" · ");
  if (moment.products.length === 0 && moment.merchants.length === 0 && !moment.imageUrl) return null;

  return (
    <View style={styles.moment}>
      {moment.imageUrl && (
        <View style={[styles.momentImage, { backgroundColor: t.surface }]}>
          <Photo url={moment.imageUrl} style={StyleSheet.absoluteFill} />
        </View>
      )}
      <View style={styles.momentHeader}>
        <Text style={[styles.momentTitle, { color: t.text }]} accessibilityRole="header">
          {moment.title}
        </Text>
        {lede ? <Text style={[styles.meta, { color: t.muted }]}>{lede}</Text> : null}
      </View>
      {moment.products.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} decelerationRate="fast">
          {moment.products.map((p) => (
            <DishCard
              key={p.productId}
              width={dishWidth}
              name={p.name}
              imageUrl={p.imageUrl}
              priceMinor={p.fromPriceMinor}
              merchantName={p.merchant.name}
              open={p.merchant.openNow}
              onPress={() => {
                touch(p.merchant.slug);
                router.push({
                  pathname: "/product/[slug]/[productId]",
                  params: { slug: p.merchant.slug, productId: p.productId, then: "merchant", ...(campaignId && { campaign: campaignId }) },
                });
              }}
            />
          ))}
        </ScrollView>
      )}
      {moment.merchants.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, styles.momentMerchants]}>
          {moment.merchants.map((m) => (
            <Pressable
              key={m.slug}
              onPress={() => {
                touch(m.slug);
                router.push({ pathname: "/merchant/[slug]", params: { slug: m.slug } });
              }}
              accessibilityRole="button"
              accessibilityLabel={`${m.name}, participa de ${moment.title}`}
              style={({ pressed }) => [styles.momentMerchant, { backgroundColor: t.surface, transform: [{ scale: pressed ? 0.97 : 1 }] }]}
            >
              <View style={[styles.momentLogo, { backgroundColor: t.background }]}>
                <Photo small url={m.logoUrl ?? m.coverUrl} style={StyleSheet.absoluteFill} />
              </View>
              <Text style={[styles.momentMerchantName, { color: t.text }]} numberOfLines={1}>
                {m.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function SectionHeader({ title }: { title: string }) {
  const t = useTheme();
  return (
    <Text style={[styles.sectionTitle, { color: t.text }]} accessibilityRole="header">
      {title}
    </Text>
  );
}

/**
 * Fondo del círculo de las ilustraciones (ADR 0073): crema cálido en claro, en vez del gris que las
 * apagaba; en oscuro, un marrón medio para que los colores no se pierdan sobre el fondo.
 */
const PILL_BG = { light: "#FFF1E2", dark: "#3A3129" } as const;

/** Categoría del inicio con su ilustración y el nombre debajo. */
function FoodTypePill({
  label,
  emoji,
  illustration,
  selected,
  onPress,
}: {
  label: string;
  emoji: string;
  illustration?: number;
  selected: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  const scheme = useColorSchemeName();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.pill, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.pillIcon, { backgroundColor: selected ? t.accentSoft : scheme === "dark" ? PILL_BG.dark : PILL_BG.light, borderColor: selected ? t.accent : "transparent" }]}>
        {illustration ? (
          <Image source={illustration} style={styles.pillIllustration} contentFit="contain" aria-hidden />
        ) : (
          <Text style={styles.pillEmoji} aria-hidden>
            {emoji}
          </Text>
        )}
      </View>
      <Text style={[styles.pillText, { color: selected ? t.text : t.muted, fontWeight: selected ? "700" : "500" }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** «Volver a pedir»: el comercio y lo que pediste la última vez. Abre su menú. */
function ReorderCard({ merchantName, items, loading, disabled, onPress }: { merchantName: string; items: string; loading: boolean; disabled: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Volver a pedir en ${merchantName}: ${items}`}
      accessibilityState={{ disabled, busy: loading }}
      disabled={disabled}
      style={({ pressed }) => [styles.reorder, { backgroundColor: t.surface, opacity: disabled ? 0.55 : pressed ? 0.75 : 1 }]}
    >
      <Text style={[styles.reorderName, { color: t.text }]} numberOfLines={1}>
        {merchantName}
      </Text>
      <Text style={[styles.reorderItems, { color: t.muted }]} numberOfLines={2}>
        {items}
      </Text>
      <Text style={[styles.reorderCta, { color: t.text }]}>{loading ? "Armando carrito…" : "Pedir de nuevo"}</Text>
    </Pressable>
  );
}

/**
 * Plato con foto grande: lo primero que se mira. Si el comercio está cerrado se ve igual (se puede
 * programar), con la marca «Cerrado» sobre la foto.
 */
function DishCard({
  width,
  name,
  imageUrl,
  priceMinor,
  merchantName,
  open,
  onPress,
}: {
  /** Dos tarjetas enteras por pantalla (`dishWidth`): se ve que la fila sigue y se pueden comparar. */
  width: number;
  name: string;
  imageUrl: string | null;
  priceMinor: number;
  merchantName: string;
  open: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${formatARSWhole(priceMinor)}, en ${merchantName}${open ? "" : ", cerrado ahora"}`}
      style={({ pressed }) => [styles.dish, { width, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.dishPhoto, { height: Math.round(width * 0.8), backgroundColor: t.surface }]}>
        <Photo small url={imageUrl} style={StyleSheet.absoluteFill} />
        {!open && (
          <View style={[styles.dishTag, { backgroundColor: t.background }]}>
            <Text style={[styles.dishTagText, { color: t.text }]}>Cerrado</Text>
          </View>
        )}
      </View>
      <View style={styles.dishBody}>
        {/* Nombre y precio uno abajo del otro: en media pantalla no entran en una línea. */}
        <Text style={[styles.dishName, { color: t.text }]} numberOfLines={2}>
          {name}
        </Text>
        <Text style={[styles.dishPrice, { color: t.text }]}>{formatARSWhole(priceMinor)}</Text>
        <Text style={[styles.meta, { color: t.muted }]} numberOfLines={1}>
          {merchantName}
        </Text>
      </View>
    </Pressable>
  );
}

/** Chip de la fila de orden y filtros: alterna, o abre opciones (con la flecha). */
function FilterChip({
  label,
  icon,
  selected,
  dropdown,
  onPress,
}: {
  label: string;
  icon?: IconName;
  selected?: boolean;
  dropdown?: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  const fg = selected ? t.primaryText : t.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      accessibilityLabel={dropdown ? `${label}. Cambiar` : label}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: selected ? t.primary : t.background, borderColor: selected ? t.primary : t.border, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      {icon && <Icon name={icon} size={16} color={fg} />}
      <Text style={[styles.chipText, { color: fg }]}>{label}</Text>
      {dropdown && <Icon name="chevronDown" size={16} color={fg} />}
    </Pressable>
  );
}

/** Hoja de opciones desde abajo (orden, tipo de local, precio). Elegir cierra. */
function OptionSheet({
  visible,
  title,
  options,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: { id: string | null; label: string; hint?: string }[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <Text style={[styles.sheetTitle, { color: t.text }]} accessibilityRole="header">
        {title}
      </Text>
      {options.map((o) => {
        const isSelected = o.id === selected;
        return (
          <Pressable
            key={o.id ?? "all"}
            accessibilityRole="radio"
            accessibilityState={{ checked: isSelected }}
            onPress={() => {
              onSelect(o.id);
              onClose();
            }}
            style={({ pressed }) => [styles.option, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.optionLabel, { color: t.text, fontWeight: isSelected ? "700" : "500" }]}>{o.label}</Text>
              {o.hint && <Text style={[styles.meta, { color: t.muted }]}>{o.hint}</Text>}
            </View>
            <View style={[styles.radio, { borderColor: isSelected ? t.primary : t.border }]}>
              {isSelected && <View style={[styles.radioDot, { backgroundColor: t.primary }]} />}
            </View>
          </Pressable>
        );
      })}
    </BottomSheet>
  );
}

function deliveryText(m: CityMerchant): string | null {
  if (!m.acceptsDelivery) return null;
  return m.minDeliveryFeeMinor === 0 ? "Envío gratis" : `Envío ${formatARSWhole(m.minDeliveryFeeMinor ?? 0)}`;
}

/** Fila de la lista de comercios. */
function MerchantRow({
  merchant: m,
  categorySlug,
  categoryName,
  sponsored,
  favorite,
  favoritePending,
  onToggleFavorite,
  onPress,
}: {
  merchant: CityMerchant;
  categorySlug: string | undefined;
  categoryName: string | undefined;
  /** Destacado pago (ADR 0073): lleva «Publicidad», como los banners. */
  sponsored: boolean;
  favorite: boolean;
  favoritePending: boolean;
  onToggleFavorite: () => void;
  onPress: () => void;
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
        accessibilityLabel={[m.displayName, sponsored ? "publicidad" : null, m.isNew ? "nuevo en Voyya" : null, m.openNow && m.delayMinutes != null ? "con demora" : null, m.openNow ? eta ?? "abierto" : closed].filter(Boolean).join(", ")}
        style={({ pressed }) => [styles.merchantMain, { opacity: pressed ? 0.65 : 1 }]}
      >
      <View style={[styles.merchantLogo, { backgroundColor: t.surface }]}>
        <Photo
          small
          url={m.logoUrl}
          style={[StyleSheet.absoluteFill, { opacity: m.openNow ? 1 : 0.5 }]}
          fallback={<RubroArt slug={categorySlug} size={44} dim={!m.openNow} />}
        />
      </View>
      <View style={styles.merchantBody}>
        <View style={styles.merchantTop}>
          <Text style={[styles.merchantName, { color: t.text }]} numberOfLines={1}>
            {m.displayName}
          </Text>
          {m.openNow && m.delayMinutes != null && (
            <View style={[styles.newTag, { backgroundColor: t.accentSoft }]}>
              <Text style={[styles.newTagText, { color: t.accent }]}>Con demora</Text>
            </View>
          )}
          {m.offer && (
            <View style={[styles.newTag, { backgroundColor: t.accent }]}>
              <Text style={[styles.newTagText, { color: t.accentText }]}>{m.offer.label}</Text>
            </View>
          )}
          {m.isNew && (
            <View style={[styles.newTag, { backgroundColor: t.brandSoft }]}>
              <Text style={[styles.newTagText, { color: t.brandInk }]}>Nuevo</Text>
            </View>
          )}
          {m.homemade && (
            <View style={[styles.newTag, { backgroundColor: t.brandSoft }]}>
              <Text style={[styles.newTagText, { color: t.brandInk }]}>Hecho en casa</Text>
            </View>
          )}
          {m.scheduledOnly && (
            <View style={[styles.newTag, { backgroundColor: t.surface }]}>
              <Text style={[styles.newTagText, { color: t.text }]}>Solo programados</Text>
            </View>
          )}
        </View>
        <Text style={[styles.meta, { color: t.muted }]} numberOfLines={1}>
          {sponsored && <Text style={{ color: t.muted, fontWeight: "600" }}>Publicidad{"  "}</Text>}
          {m.rating && (
            <Text style={{ color: t.text, fontWeight: "700" }}>
              <Text style={{ color: t.accent }}>★</Text> {m.rating.average.toLocaleString("es-AR", { minimumFractionDigits: 1 })} ({m.rating.count}){"  "}
            </Text>
          )}
          {[categoryName, m.priceLevel ? PRICE_LABEL[m.priceLevel] : null].filter(Boolean).join("  ")}
        </Text>
        {closed ? (
          <Text style={[styles.closedText, { color: m.schedulingEnabled ? t.text : t.muted }]} numberOfLines={1}>
            {closed}
          </Text>
        ) : (
          <View style={styles.merchantInfo}>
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

function InfoBit({ icon, label, t, strong }: { icon: IconName; label: string; t: Theme; strong?: boolean }) {
  return (
    <View style={styles.infoBit}>
      <Icon name={icon} size={14} color={strong ? t.text : t.muted} />
      <Text style={[styles.infoText, { color: strong ? t.text : t.muted, fontWeight: strong ? "700" : "400" }]}>{label}</Text>
    </View>
  );
}

function EmptyResults({ t, message, onClear }: { t: Theme; message: string; onClear?: () => void }) {
  return (
    <View style={styles.empty}>
      <Icon name="store" size={40} color={t.muted} />
      <Text style={{ color: t.muted, textAlign: "center" }}>{message}</Text>
      {onClear && <Button label="Ver todos" variant="outline" onPress={onClear} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: space.xl * 2 },

  wash: { position: "absolute", top: 0, left: 0, right: 0, height: 220 },
  header: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md },
  where: { flex: 1, flexDirection: "row", alignItems: "center", gap: 4 },
  whereText: { fontSize: 16, fontWeight: "700", flexShrink: 1 },
  bell: { width: 44, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth },
  bellDot: { position: "absolute", top: 9, right: 10, width: 10, height: 10, borderRadius: radius.pill, borderWidth: 2 },

  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    height: 50,
    marginHorizontal: space.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 16, height: "100%" },

  moment: { marginTop: space.xl, gap: space.md },
  momentImage: { marginHorizontal: space.lg, aspectRatio: 2, borderRadius: radius.lg, overflow: "hidden" },
  momentHeader: { paddingHorizontal: space.lg, gap: 2 },
  momentTitle: { fontFamily: font.display, fontSize: 21, fontWeight: "700", letterSpacing: -0.3 },
  momentMerchants: { gap: space.sm },
  momentMerchant: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.pill, paddingVertical: 6, paddingLeft: 6, paddingRight: space.md, maxWidth: 220 },
  momentLogo: { width: 28, height: 28, borderRadius: radius.pill, overflow: "hidden" },
  momentMerchantName: { fontSize: 14, fontWeight: "600", flexShrink: 1 },

  sectionTitle: {
    fontFamily: font.display,
    fontSize: 21,
    fontWeight: "700",
    letterSpacing: -0.3,
    paddingHorizontal: space.lg,
    marginTop: space.xl,
    marginBottom: space.md,
  },
  row: { gap: space.md, paddingHorizontal: space.lg, paddingVertical: 4 },

  categories: { gap: space.sm, marginTop: space.md },
  pill: { alignItems: "center", gap: 4, width: 64 },
  pillIcon: { width: 54, height: 54, borderRadius: radius.pill, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  pillEmoji: { fontSize: 25, lineHeight: 30 },
  pillIllustration: { width: 44, height: 44 },
  pillText: { alignSelf: "stretch", fontSize: 12, lineHeight: 15, textAlign: "center" },

  rateNudge: { marginHorizontal: space.lg, marginTop: space.lg, borderRadius: radius.md, padding: space.md, gap: 4 },
  rateNudgeTitle: { fontSize: 15, fontWeight: "700" },
  rateNudgeStars: { flexDirection: "row", gap: space.sm },
  rateNudgeStar: { fontSize: 32, lineHeight: 38 },
  reorder: { width: 220, borderRadius: radius.md, padding: space.md, gap: 4 },
  reorderName: { fontSize: 15, fontWeight: "700" },
  reorderItems: { fontSize: 14, lineHeight: 19, minHeight: 38 },
  reorderCta: { fontSize: 14, fontWeight: "700", textDecorationLine: "underline", marginTop: 2 },

  dish: { gap: space.sm },
  dishPhoto: { borderRadius: radius.lg, overflow: "hidden" },
  dishTag: { position: "absolute", top: space.sm, left: space.sm, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 3 },
  dishTagText: { fontSize: 12, fontWeight: "700" },
  dishBody: { gap: 2, paddingHorizontal: 2 },
  dishName: { fontSize: 15, lineHeight: 19, fontWeight: "700" },
  dishPrice: { fontSize: 15, fontWeight: "700", fontVariant: ["tabular-nums"] },

  chips: { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md, height: 38 },
  chipText: { fontSize: 14, fontWeight: "600" },

  state: { paddingVertical: space.xl * 2 },
  list: { paddingHorizontal: space.lg },
  merchant: { flexDirection: "row", gap: space.md, paddingVertical: space.md },
  merchantMain: { flex: 1, minWidth: 0, flexDirection: "row", gap: space.md },
  favorite: { width: 42, height: 42, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  merchantLogo: { width: 64, height: 64, borderRadius: radius.md, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  merchantBody: { flex: 1, gap: 3 },
  merchantTop: { flexDirection: "row", alignItems: "center", gap: space.sm },
  merchantName: { flex: 1, fontSize: 16, fontWeight: "700" },
  merchantInfo: { flexDirection: "row", flexWrap: "wrap", gap: space.md, marginTop: 2 },
  meta: { fontSize: 13 },
  newTag: { borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2 },
  newTagText: { fontSize: 12, fontWeight: "700" },
  closedText: { fontSize: 13, fontWeight: "600", marginTop: 2 },
  infoBit: { flexDirection: "row", alignItems: "center", gap: 4 },
  infoText: { fontSize: 13 },
  empty: { alignItems: "center", gap: space.md, paddingVertical: space.xl * 2 },

  sheetTitle: { fontFamily: font.display, fontSize: 20, fontWeight: "700", marginBottom: space.sm },
  option: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  optionLabel: { fontSize: 16 },
  radio: { width: 22, height: 22, borderRadius: radius.pill, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: radius.pill },
});
