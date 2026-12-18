import type { paths, PublicProduct } from "@pedilo/api-client";
import { formatARSWhole, rankSearchResults } from "@pedilo/domain";
import { useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type NativeScrollEvent,
  TextInput as RNTextInput,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  Share,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { Text, TextInput } from "@/components/text";
import { CartBar } from "@/components/cart-bar";
import { Coupon } from "@/components/coupon";
import { RubroArt } from "@/components/rubro-art";
import { Photo } from "@/components/photo";
import { MerchantSkeleton } from "@/components/skeleton";
import { ProductTile, productPrices } from "@/components/product-tile";
import { categoryIcon, Icon, type IconName } from "@/components/icon";
import { Badge, Centered, ErrorState } from "@/components/ui";
import { onAnalyticsReady, track } from "@/lib/analytics";
import { useAccount, useRequireAccount } from "@/lib/account";
import { useCustomerFavorites, useMerchantCategories, useMerchantMenu, useToggleCustomerFavorite } from "@/lib/api";
import { storeUrl } from "@/lib/config";
import { offerScope, offerTitleAddsInfo } from "@/lib/offers";
import { etaLabel } from "@/lib/merchant-labels";
import { useQuickAdd } from "@/lib/quick-add";
import { font, radius, space, type Theme, useTheme } from "@/lib/theme";

type PublicOffer = paths["/v1/public/merchants/{slug}"]["get"]["responses"][200]["content"]["application/json"]["offers"][number];

interface MenuSectionData {
  key: string;
  title: string;
  data: PublicProduct[];
}

const BAR_HEIGHT = 52;
const TABS_HEIGHT = 48;

/**
 * Menú de un comercio: portada, datos de la sucursal y productos por sección, con búsqueda.
 * Al pasar la portada aparece una barra fija con el nombre y las secciones para saltar entre ellas.
 */
export default function MerchantScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const menu = useMerchantMenu(slug);
  const categories = useMerchantCategories();
  const { registered } = useAccount();
  const requireAccount = useRequireAccount();
  const favorites = useCustomerFavorites(registered);
  const toggleFavorite = useToggleCustomerFavorite();
  const [query, setQuery] = useState("");
  const [headerHeight, setHeaderHeight] = useState(0);
  const [compact, setCompact] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const listRef = useRef<SectionList<PublicProduct, MenuSectionData>>(null);
  const searchRef = useRef<ComponentRef<typeof RNTextInput>>(null);
  // Mientras se salta a una sección tocando su pestaña, no se pisa la pestaña activa al scrollear.
  const jumpingTo = useRef<string | null>(null);

  const sections = useMemo<MenuSectionData[]>(() => {
    return (menu.data?.sections ?? [])
      .map((s) => ({
        key: s.id ?? "otros",
        title: s.name,
        data: rankSearchResults(s.products, query, (product) => `${product.name} ${product.description ?? ""}`),
      }))
      .filter((s) => s.data.length > 0);
  }, [menu.data, query]);

  // Lo más pedido (lo calcula la API): en su orden, solo lo que sigue en el menú y disponible.
  const popular = useMemo(() => {
    const byId = new Map((menu.data?.sections ?? []).flatMap((s) => s.products).map((p) => [p.id, p]));
    return (menu.data?.popularProductIds ?? []).map((id) => byId.get(id)).filter((p): p is PublicProduct => Boolean(p?.available));
  }, [menu.data]);

  // Con descuento: los productos con precio de oferta fijo (porcentaje sin mínimo), el mayor ahorro
  // primero. Sin repetir los que ya están en «Lo más pedido».
  const discounted = useMemo(() => {
    const offers = menu.data?.offers ?? [];
    if (offers.length === 0) return [];
    const seen = new Set<string>(popular.length >= 2 ? popular.map((p) => p.id) : []);
    return (menu.data?.sections ?? [])
      .flatMap((s) => s.products)
      .filter((p) => p.available && !seen.has(p.id) && seen.add(p.id))
      .map((p) => ({ p, prices: productPrices(p, offers) }))
      .filter((x) => x.prices.offer !== null)
      .sort((a, b) => b.prices.base - b.prices.offer! - (a.prices.base - a.prices.offer!))
      .slice(0, 10)
      .map((x) => x.p);
  }, [menu.data, popular]);

  const firstBranch = menu.data?.merchant.branches[0];
  // Embudo (ADR 0062): una vez por comercio abierto, cuando llega la carta.
  const viewedSlug = menu.data?.merchant.slug;
  const viewedOpen = firstBranch?.openNow ?? false;
  useEffect(() => {
    if (viewedSlug) return onAnalyticsReady(() => track("merchant_viewed", { merchant_slug: viewedSlug, is_open: viewedOpen }));
    // Solo al cambiar de comercio: que abra o cierre mientras mira no es otra visita.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewedSlug]);
  const quickAdd = useQuickAdd({
    merchantSlug: menu.data?.merchant.slug ?? "",
    merchantName: menu.data?.merchant.displayName ?? "",
    branchId: firstBranch?.id ?? "",
    open: firstBranch?.openNow ?? false,
  });

  // Estable: SectionList no admite cambiar onViewableItemsChanged después de montarse.
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { section?: unknown }[] }) => {
    const first = viewableItems.find((v) => v.section);
    const key = (first?.section as MenuSectionData | undefined)?.key ?? null;
    if (jumpingTo.current) {
      if (key === jumpingTo.current) jumpingTo.current = null;
      return;
    }
    if (key) setActiveKey(key);
  }, []);

  if (menu.isPending) {
    return (
      <View style={styles.screen}>
        <StatusBar style="light" />
        <MerchantSkeleton coverColor={t.primary} topInset={insets.top} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          hitSlop={8}
          style={[styles.floatingBack, { top: insets.top + space.sm, backgroundColor: t.card }]}
        >
          <Icon name="back" size={22} color={t.text} />
        </Pressable>
      </View>
    );
  }
  if (menu.isError) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.background }}>
        <ErrorState message="No pudimos cargar este comercio." onRetry={() => menu.refetch()} />
      </SafeAreaView>
    );
  }

  const { merchant, offers, rating } = menu.data;
  const category = categories.data?.find((c) => c.id === merchant.categoryId);
  const icon = categoryIcon(category?.slug);
  // MVP: se muestra la primera sucursal activa (la mayoría de los comercios del piloto tiene una).
  const branch = merchant.branches[0];
  const fees = branch?.zones.map((z) => z.feeMinor) ?? [];
  const minOrders = branch?.zones.map((z) => z.minOrderMinor).filter((v) => v > 0) ?? [];
  const minFee = fees.length > 0 ? Math.min(...fees) : null;
  const currentKey = activeKey ?? sections[0]?.key ?? null;

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const next = headerHeight > 0 && y > headerHeight - BAR_HEIGHT - insets.top;
    if (next !== compact) setCompact(next);
  };

  const productCount = sections.reduce((n, s) => n + s.data.length, 0);

  const jumpTo = (key: string) => {
    const sectionIndex = sections.findIndex((s) => s.key === key);
    if (sectionIndex < 0) return;
    jumpingTo.current = key;
    setActiveKey(key);
    listRef.current?.scrollToLocation({
      sectionIndex,
      itemIndex: 0,
      viewOffset: insets.top + BAR_HEIGHT + TABS_HEIGHT,
      animated: true,
    });
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const favorite = favorites.data?.merchantIds.includes(merchant.id) ?? false;
  const onFavorite = () => {
    if (requireAccount("favorite") && !toggleFavorite.isPending) toggleFavorite.mutate({ merchantId: merchant.id, favorite: !favorite });
  };
  const onShare = () => {
    const url = storeUrl(merchant.slug);
    const text = `Mirá la carta de ${merchant.displayName} en Voyya`;
    // Android solo manda el mensaje; en iOS el enlace va aparte y se ve con su vista previa.
    void Share.share(Platform.OS === "ios" ? { message: text, url } : { message: `${text}: ${url}` }, { dialogTitle: `Compartir ${merchant.displayName}` }).catch(() => {});
  };
  const actions = [
    {
      icon: favorite ? "heartFilled" : "heart",
      color: favorite ? t.accent : t.text,
      label: favorite ? `Quitar ${merchant.displayName} de favoritos` : `Agregar ${merchant.displayName} a favoritos`,
      selected: favorite,
      onPress: onFavorite,
    },
    { icon: "share", color: t.text, label: `Compartir ${merchant.displayName}`, selected: undefined, onPress: onShare },
  ] as const;
  const openProduct = (p: PublicProduct) => router.push({ pathname: "/product/[slug]/[productId]", params: { slug, productId: p.id } });
  // El «+»: agrega directo si se puede; si no (pide elegir opciones, está cerrado, hay otro pedido), abre la ficha.
  const addOrOpen = (p: PublicProduct) => {
    if (quickAdd(p)) return true;
    openProduct(p);
    return false;
  };

  // Desde la barra compacta: vuelve arriba y abre el teclado en el buscador.
  const openSearch = () => {
    listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: true });
    setTimeout(() => searchRef.current?.focus(), 350);
  };

  return (
    <View style={[styles.screen, { backgroundColor: t.background }]}>
      {/* Íconos claros sobre la portada oscura; con la barra compacta, los del tema. */}
      <StatusBar style={compact ? "auto" : "light"} />
      <SectionList
        ref={listRef}
        sections={sections}
        keyExtractor={(p) => p.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={32}
        // Si la persona baja con el dedo, el salto a una sección queda cancelado.
        onScrollBeginDrag={() => (jumpingTo.current = null)}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        // Con un menú chico se dibuja todo y saltar a una sección es exacto. Uno de súper, con
        // cientos de productos, trabaría el teléfono al abrir: se dibuja a medida que se baja.
        initialNumToRender={productCount > 80 ? 20 : 500}
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          // La sección todavía no se dibujó: ir cerca y, ya dibujada, terminar el salto.
          const target = jumpingTo.current;
          listRef.current?.getScrollResponder()?.scrollTo({ y: headerHeight + averageItemLength * index, animated: false });
          setTimeout(() => target && jumpingTo.current === target && jumpTo(target), 150);
        }}
        ListHeaderComponent={
          <View onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}>
            {/* Portada: la foto del comercio o, si no tiene, la ilustración de su tipo de local */}
            <View style={[styles.cover, { backgroundColor: t.primary, paddingTop: insets.top }]}>
              <Photo
                url={merchant.coverUrl}
                style={StyleSheet.absoluteFill}
                fallback={
                  <View style={styles.coverArt}>
                    <RubroArt slug={category?.slug} size={120} color={t.accent} />
                  </View>
                }
              />
            </View>

            {/* Datos del comercio */}
            <View style={styles.info}>
              {merchant.logoUrl && (
                <View style={[styles.logo, { backgroundColor: t.surface, borderColor: t.background }]}>
                  <Photo small url={merchant.logoUrl} style={StyleSheet.absoluteFill} accessibilityLabel={`Logo de ${merchant.displayName}`} />
                </View>
              )}
              <Text style={[styles.title, { color: t.text }]}>{merchant.displayName}</Text>
              {toggleFavorite.isError && (
                <Text accessibilityRole="alert" style={{ color: t.danger }}>No pudimos actualizar tus favoritos. Probá de nuevo.</Text>
              )}
              <View style={styles.badges}>
                {branch && (
                  <Badge
                    label={
                      merchant.paused
                        ? "Pausado por un rato"
                        : branch.openNow
                          ? "Abierto ahora"
                          : branch.closedToday
                            ? `Cerrado hoy · ${branch.closedToday.reason}`
                            : "Cerrado ahora"
                    }
                    tone={merchant.paused ? "neutral" : branch.openNow ? "success" : branch.closedToday ? "danger" : "neutral"}
                  />
                )}
                {/* Mucho trabajo (ADR 0056): el tiempo de abajo ya trae la demora sumada. */}
                {branch?.openNow && merchant.delayMinutes != null && <Badge label="Con demora" tone="accent" />}
                {category && <Text style={[styles.meta, { color: t.muted }]}>{category.name}</Text>}
              </View>
              {branch && (
                <>
                  <View style={styles.address}>
                    <Icon name="location" size={16} color={t.muted} />
                    <Text style={[styles.meta, { color: t.muted, flex: 1 }]}>
                      {branch.addressLine}
                      {branch.addressNotes ? ` · ${branch.addressNotes}` : ""}
                    </Text>
                  </View>
                  <View style={[styles.facts, { borderTopColor: t.border }]}>
                    {rating && (
                      <Fact
                        icon="star"
                        label={`${rating.count} calificaciones`}
                        value={`${rating.average.toLocaleString("es-AR", { minimumFractionDigits: 1 })} de 5`}
                        t={t}
                      />
                    )}
                    {merchant.prepMinutes != null && (
                      <Fact
                        icon="clock"
                        label="Tiempo"
                        value={etaLabel({ prepMinutes: merchant.prepMinutes, acceptsDelivery: branch.acceptsDelivery && minFee !== null }) ?? ""}
                        t={t}
                      />
                    )}
                    {branch.acceptsPickup && <Fact icon="pickup" label="Retiro" value="Sin costo" t={t} />}
                    {branch.acceptsDelivery && minFee !== null && (
                      <Fact icon="delivery" label="Envío" value={minFee === 0 ? "Gratis" : `desde ${formatARSWhole(minFee)}`} t={t} />
                    )}
                    {minOrders.length > 0 && <Fact icon="cart" label="Mínimo" value={formatARSWhole(Math.min(...minOrders))} t={t} />}
                  </View>
                </>
              )}
            </View>

            {/* Ofertas vigentes (ADR 0030) */}
            {offers.length > 0 && (
              <View style={styles.offers}>
                {offers.map((o) => (
                  // Cupón (ADR 0073): el descuento en el talón; a qué aplica y las condiciones del otro lado.
                  <View key={o.id} accessible>
                    <Coupon label={o.label}>
                      {offerTitleAddsInfo(o.title, o.label) && <Text style={{ color: t.text, fontWeight: "700", fontSize: 15 }}>{o.title}</Text>}
                      <Text style={{ color: t.text, fontSize: 15, lineHeight: 21 }}>{offerScope(o.productNames)}</Text>
                      {(o.minSubtotalMinor > 0 || o.maxDiscountMinor) && (
                        <Text style={[styles.meta, { color: t.muted }]}>
                          {[
                            o.minSubtotalMinor > 0 ? `Comprando desde ${formatARSWhole(o.minSubtotalMinor)}` : null,
                            o.maxDiscountMinor ? `hasta ${formatARSWhole(o.maxDiscountMinor)} de descuento` : null,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </Text>
                      )}
                    </Coupon>
                  </View>
                ))}
              </View>
            )}

            {/* Lo más pedido */}
            {popular.length >= 2 && (
              <>
                <Text style={[styles.rowTitle, { color: t.text }]}>Lo más pedido</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tiles}>
                  {popular.map((p) => (
                    <ProductTile
                      key={p.id}
                      product={p}
                      offers={offers}
                      icon={icon}
                      size={148}
                      onOpen={() => openProduct(p)}
                      onAdd={() => addOrOpen(p)}
                    />
                  ))}
                </ScrollView>
              </>
            )}

            {/* Con descuento */}
            {discounted.length >= 2 && (
              <>
                <Text style={[styles.rowTitle, { color: t.text }]}>Con descuento</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tiles}>
                  {discounted.map((p) => (
                    <ProductTile
                      key={p.id}
                      product={p}
                      offers={offers}
                      icon={icon}
                      size={148}
                      onOpen={() => openProduct(p)}
                      onAdd={() => addOrOpen(p)}
                    />
                  ))}
                </ScrollView>
              </>
            )}

            {/* Búsqueda */}
            <View style={[styles.search, { backgroundColor: t.surface }]}>
              <Icon name="search" size={20} color={t.muted} />
              <TextInput
                ref={searchRef}
                value={query}
                onChangeText={setQuery}
                placeholder="Buscar en el menú"
                placeholderTextColor={t.muted}
                accessibilityLabel="Buscar en el menú"
                style={[styles.searchInput, { color: t.text }]}
                clearButtonMode="while-editing"
              />
            </View>

            {sections.length > 1 && (
              <SectionTabs sections={sections} activeKey={currentKey} onPress={jumpTo} style={{ marginTop: space.md }} />
            )}
          </View>
        }
        ListEmptyComponent={
          <Centered>
            <Icon name="store" size={40} color={t.muted} />
            <Text style={{ color: t.muted, textAlign: "center" }}>
              {query ? `Nada coincide con «${query.trim()}».` : "Este comercio todavía no cargó su menú."}
            </Text>
          </Centered>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: t.text }]}>{section.title}</Text>
            <Text style={[styles.meta, { color: t.muted }]}>{section.data.length}</Text>
          </View>
        )}
        renderItem={({ item }) => (
          <ProductCard product={item} offers={offers} icon={icon} onPress={() => openProduct(item)} onAdd={() => addOrOpen(item)} />
        )}
      />

      {/* Botón volver flotante sobre la portada */}
      {!compact && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          onPress={back}
          hitSlop={8}
          style={[styles.floatingBack, { top: insets.top + space.sm, backgroundColor: t.card }]}
        >
          <Icon name="back" size={22} color={t.text} />
        </Pressable>
      )}

      {!compact && (
        <View style={[styles.floatingActions, { top: insets.top + space.sm }]}>
          {actions.map((a) => (
            <Pressable
              key={a.icon === "share" ? "share" : "favorite"}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              accessibilityState={{ selected: a.selected }}
              onPress={a.onPress}
              hitSlop={4}
              style={({ pressed }) => [styles.floatingAction, { backgroundColor: t.card, opacity: pressed ? 0.7 : 1 }]}
            >
              <Icon name={a.icon} size={21} color={a.color} />
            </Pressable>
          ))}
        </View>
      )}

      {/* Barra compacta al pasar la portada */}
      {compact && (
        <View style={[styles.compact, { paddingTop: insets.top, backgroundColor: t.background, borderBottomColor: t.border }]}>
          <View style={styles.compactBar}>
            <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={back} hitSlop={12} style={styles.compactBack}>
              <Icon name="back" size={22} color={t.text} />
            </Pressable>
            <Text style={[styles.compactTitle, { color: t.text }]} numberOfLines={1}>
              {merchant.displayName}
            </Text>
            {actions.map((a) => (
              <Pressable
                key={a.icon === "share" ? "share" : "favorite"}
                accessibilityRole="button"
                accessibilityLabel={a.label}
                accessibilityState={{ selected: a.selected }}
                onPress={a.onPress}
                hitSlop={4}
                style={styles.compactBack}
              >
                <Icon name={a.icon} size={21} color={a.color} />
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityLabel="Buscar en el menú" onPress={openSearch} hitSlop={12} style={styles.compactBack}>
              <Icon name="search" size={22} color={t.text} />
            </Pressable>
          </View>
          {sections.length > 1 && <SectionTabs sections={sections} activeKey={currentKey} onPress={jumpTo} />}
        </View>
      )}

      <CartBar onlyFor={slug} />
    </View>
  );
}

function SectionTabs({
  sections,
  activeKey,
  onPress,
  style,
}: {
  sections: MenuSectionData[];
  activeKey: string | null;
  onPress: (key: string) => void;
  style?: object;
}) {
  const t = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[{ height: TABS_HEIGHT, flexGrow: 0 }, style]}
      contentContainerStyle={styles.tabs}
    >
      {sections.map((s) => {
        const active = s.key === activeKey;
        return (
          <Pressable
            key={s.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onPress(s.key)}
            style={[styles.tab, { backgroundColor: active ? t.primary : t.surface }]}
          >
            <Text style={[styles.tabText, { color: active ? t.primaryText : t.text }]}>{s.title}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function Fact({ icon, label, value, t }: { icon: IconName; label: string; value: string; t: Theme }) {
  return (
    <View style={styles.fact}>
      <View style={[styles.factIcon, { backgroundColor: t.surface }]}>
        <Icon name={icon} size={16} color={t.text} />
      </View>
      <Text style={[styles.factValue, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        {value}
      </Text>
      <Text style={[styles.factLabel, { color: t.muted }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Tarjeta de producto. Sin fotos todavía: miniatura con el ícono del rubro. */
function ProductCard({
  product: p,
  offers,
  icon,
  onPress,
  onAdd,
}: {
  product: PublicProduct;
  offers: PublicOffer[];
  icon: IconName;
  onPress: () => void;
  onAdd: () => boolean;
}) {
  const t = useTheme();
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const id = setTimeout(() => setAdded(false), 1200);
    return () => clearTimeout(id);
  }, [added]);
  // Precio con oferta, si no depende del resto del pedido (porcentaje sin mínimo).
  const { base, offer: offerPrice, prefix } = productPrices(p, offers);
  const price = `${prefix}${formatARSWhole(base)}`;
  // Alcanzado por una oferta con condiciones: solo la etiqueta.
  const conditional = offerPrice === null ? offers.find((o) => !o.productIds || o.productIds.includes(p.id)) : undefined;
  return (
    // El «+» va encima de la fila y no adentro: un botón dentro de otro no es válido.
    <View>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${p.name}, ${price}${p.available ? "" : ", sin stock"}`}
      style={({ pressed }) => [
        styles.product,
        { borderBottomColor: t.border, opacity: pressed ? 0.6 : p.available ? 1 : 0.55 },
      ]}
    >
      <View style={styles.productBody}>
        <Text style={[styles.productName, { color: t.text }]} numberOfLines={2}>
          {p.name}
        </Text>
        {p.description && (
          <Text style={[styles.meta, { color: t.muted }]} numberOfLines={2}>
            {p.description}
          </Text>
        )}
        <View style={styles.productFooter}>
          {offerPrice !== null ? (
            <>
              <Text style={[styles.price, { color: t.accent }]}>{`${prefix}${formatARSWhole(offerPrice)}`}</Text>
              <Text style={[styles.meta, { color: t.muted, textDecorationLine: "line-through" }]}>{formatARSWhole(base)}</Text>
            </>
          ) : (
            <Text style={[styles.price, { color: t.text }]}>{price}</Text>
          )}
          {conditional && (
            <Text style={[styles.meta, { color: t.accent, fontWeight: "700" }]}>
              {conditional.label}
              {conditional.minSubtotalMinor > 0 ? ` desde ${formatARSWhole(conditional.minSubtotalMinor)}` : ""}
            </Text>
          )}
          {p.ageRestricted && <Badge label="+18" />}
          {!p.available && <Badge label="Sin stock" tone="danger" />}
        </View>
      </View>
      <View style={[styles.thumb, { backgroundColor: t.surface }]}>
        <Photo
          small
          url={p.imageUrl}
          style={[StyleSheet.absoluteFill, { borderRadius: radius.md, opacity: p.available ? 1 : 0.5 }]}
          fallback={<Icon name={icon} size={34} color={t.muted} />}
        />
      </View>
      </Pressable>
      {p.available && (
        // Misma geometría que la fila: la foto a la derecha, y el «+» en su esquina.
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.productOverlay]}>
          <View pointerEvents="box-none" style={styles.thumbFrame}>
            <Pressable
              onPress={() => {
                if (onAdd()) setAdded(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={added ? `${p.name} agregado` : `Agregar ${p.name}`}
              hitSlop={8}
              style={[styles.addButton, { backgroundColor: added ? t.success : t.primary, borderColor: t.card }]}
            >
              <Icon name={added ? "check" : "add"} size={18} color={t.primaryText} />
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: space.xl * 2, flexGrow: 1 },

  cover: { height: 190, alignItems: "center", justifyContent: "center" },
  coverArt: {
    width: 120,
    height: 120,
    borderRadius: radius.pill,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
  floatingBack: { position: "absolute", left: space.lg, width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  floatingActions: { position: "absolute", right: space.lg, flexDirection: "row", gap: space.sm },
  floatingAction: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },

  info: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.sm },
  // El logo se apoya sobre el borde de la portada; el borde del color del fondo lo recorta.
  logo: { width: 72, height: 72, borderRadius: radius.md, borderWidth: 3, overflow: "hidden", marginTop: -36 - space.lg, marginBottom: space.xs },
  title: { fontFamily: font.display, fontSize: 30, lineHeight: 33, fontWeight: "800", letterSpacing: -0.6 },
  badges: { flexDirection: "row", alignItems: "center", gap: space.sm },
  address: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
  meta: { fontSize: 13 },
  offers: { gap: space.sm, marginTop: space.lg, marginHorizontal: space.lg },
  // Todos en una fila, en columnas iguales: ícono, valor y nombre centrados.
  facts: { flexDirection: "row", gap: space.xs, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, marginTop: space.xs },
  fact: { flex: 1, alignItems: "center", gap: 4 },
  factIcon: { width: 32, height: 32, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  factLabel: { fontSize: 11 },
  factValue: { fontFamily: font.display, fontSize: 15, fontWeight: "700" },

  rowTitle: { fontFamily: font.display, fontSize: 21, fontWeight: "700", letterSpacing: -0.3, paddingHorizontal: space.lg, marginTop: space.xl, marginBottom: space.md },
  tiles: { paddingHorizontal: space.lg, gap: space.md },
  search: { flexDirection: "row", alignItems: "center", gap: space.sm, marginHorizontal: space.lg, marginTop: space.lg, borderRadius: radius.md, paddingHorizontal: space.lg, height: 48 },
  searchInput: { flex: 1, fontSize: 16, height: "100%" },

  tabs: { gap: space.sm, paddingHorizontal: space.lg, alignItems: "center" },
  tab: { borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: 8 },
  tabText: { fontSize: 14, fontWeight: "600" },

  compact: { position: "absolute", top: 0, left: 0, right: 0, paddingBottom: space.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  compactBar: { height: BAR_HEIGHT, flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg },
  compactBack: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  compactTitle: { fontFamily: font.display, fontSize: 18, fontWeight: "700", flex: 1 },

  sectionHeader: { flexDirection: "row", alignItems: "baseline", gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.xl, paddingBottom: space.xs },
  sectionTitle: { fontFamily: font.display, fontSize: 21, fontWeight: "700", letterSpacing: -0.3 },

  product: { flexDirection: "row", gap: space.md, marginHorizontal: space.lg, paddingVertical: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  productBody: { flex: 1, gap: 4 },
  productName: { fontSize: 16, fontWeight: "600" },
  productFooter: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, marginTop: "auto", paddingTop: space.xs },
  price: { fontFamily: font.display, fontSize: 16, fontWeight: "700" },
  thumb: { width: 104, height: 104, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  productOverlay: { marginHorizontal: space.lg, paddingVertical: space.lg, alignItems: "flex-end" },
  thumbFrame: { width: 104, height: 104 },
  addButton: {
    position: "absolute",
    right: -6,
    bottom: -6,
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
});
