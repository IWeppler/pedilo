import { type IllustrationName, illustrations } from "@pedilo/illustrations";
import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";
import { type ColorValue, Platform, type StyleProp, View, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

/**
 * Íconos de la app: SF Symbols en iOS y Material Symbols en Android/web (vía `expo-symbols`).
 * Se nombran por intención para no repetir el par iOS/Android en cada pantalla.
 */
const ICONS = {
  home: { ios: "house.fill", android: "home" },
  work: { ios: "briefcase.fill", android: "work" },
  orders: { ios: "list.bullet.rectangle.portrait", android: "receipt_long" },
  cart: { ios: "bag.fill", android: "shopping_bag" },
  search: { ios: "magnifyingglass", android: "search" },
  location: { ios: "mappin.and.ellipse", android: "location_on" },
  map: { ios: "map", android: "map" },
  chevronDown: { ios: "chevron.down", android: "expand_more" },
  chevronRight: { ios: "chevron.right", android: "chevron_right" },
  filter: { ios: "slider.horizontal.3", android: "tune" },
  store: { ios: "storefront.fill", android: "storefront" },
  food: { ios: "fork.knife", android: "lunch_dining" },
  kiosk: { ios: "cup.and.saucer.fill", android: "local_convenience_store" },
  grocery: { ios: "cart.fill", android: "local_grocery_store" },
  electronics: { ios: "headphones", android: "devices" },
  handmade: { ios: "birthday.cake.fill", android: "cake" },
  delivery: { ios: "bicycle", android: "delivery_dining" },
  pickup: { ios: "bag", android: "takeout_dining" },
  clock: { ios: "clock", android: "schedule" },
  grid: { ios: "square.grid.2x2.fill", android: "category" },
  back: { ios: "chevron.left", android: "arrow_back" },
  chat: { ios: "bubble.left.and.bubble.right.fill", android: "chat" },
  send: { ios: "paperplane.fill", android: "send" },
  add: { ios: "plus", android: "add" },
  remove: { ios: "minus", android: "remove" },
  close: { ios: "xmark", android: "close" },
  check: { ios: "checkmark", android: "check" },
  trash: { ios: "trash", android: "delete" },
  cash: { ios: "banknote", android: "payments" },
  bank: { ios: "building.columns", android: "account_balance" },
  card: { ios: "creditcard.fill", android: "credit_card" },
  lock: { ios: "lock.fill", android: "lock" },
  calendar: { ios: "calendar", android: "calendar_month" },
  bolt: { ios: "bolt.fill", android: "bolt" },
  warning: { ios: "exclamationmark.triangle.fill", android: "warning" },
  note: { ios: "square.and.pencil", android: "edit_note" },
  info: { ios: "info.circle", android: "info" },
  ticket: { ios: "ticket", android: "confirmation_number" },
  bell: { ios: "bell", android: "notifications" },
  offline: { ios: "wifi.slash", android: "wifi_off" },
  sound: { ios: "speaker.wave.2.fill", android: "volume_up" },
  contrast: { ios: "circle.lefthalf.filled", android: "contrast" },
  person: { ios: "person.crop.circle", android: "account_circle" },
  star: { ios: "star.fill", android: "star" },
  share: { ios: "square.and.arrow.up", android: "share" },
  heart: { ios: "heart", android: "favorite_border" },
  heartFilled: { ios: "heart.fill", android: "favorite" },
  logout: { ios: "rectangle.portrait.and.arrow.right", android: "logout" },
  shield: { ios: "hand.raised.fill", android: "privacy_tip" },
  chart: { ios: "chart.bar.fill", android: "bar_chart" },
} as const satisfies Record<string, ComponentProps<typeof SymbolView>["name"]>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 22,
  color,
  style,
}: {
  name: IconName;
  size?: number;
  color: ColorValue;
  style?: StyleProp<ViewStyle>;
}) {
  const symbol = ICONS[name];
  // En Android y web los símbolos salen de la fuente Material Symbols, que dibuja «favorite» solo
  // con el borde (el relleno es otra variante de la fuente): el corazón lleno va dibujado acá.
  if (name === "heartFilled" && Platform.OS !== "ios") {
    return (
      <View style={[{ width: size, height: size }, style]}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Path
            fill={color}
            d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
          />
        </Svg>
      </View>
    );
  }
  return (
    <SymbolView
      name={{ ios: symbol.ios, android: symbol.android, web: symbol.android }}
      size={size}
      tintColor={color}
      style={style}
    />
  );
}

/** Ícono de cada rubro según su slug (los define el seed). Rubros nuevos caen en «comercio». */
/** Emoji de cada tipo de comida del inicio (ADR 0027). Uno nuevo del admin usa el plato. */
const FOOD_EMOJI: Record<string, string> = {
  hamburguesas: "🍔",
  pizzas: "🍕",
  snacks: "🍿",
  bebidas: "🥤",
  postres: "🍰",
  saludable: "🥗",
  empanadas: "🥟",
  helados: "🍦",
  sushi: "🍣",
  cafeteria: "☕",
  "lomitos-y-sandwiches": "🥪",
  milanesas: "🍽️",
  pastas: "🍝",
  parrilla: "🥩",
  cervezas: "🍺",
  panaderia: "🥐",
};

/** Emoji de cada rubro para las tarjetas grandes del inicio. Uno nuevo del admin usa la tienda. */
const RUBRO_EMOJI: Record<string, string> = {
  gastronomia: "🍔",
  panaderias: "🥐",
  kioscos: "🍫",
  supermercados: "🛒",
  emprendedores: "🎁",
  heladerias: "🍦",
  bebidas: "🥤",
};

/**
 * Ilustración de marca de cada rubro (packages/illustrations). Los que todavía no tienen la suya
 * (uno nuevo del admin) siguen con el emoji. Hoja 02 (ADR 0073): dos objetos por rubro, un color dominante cada uno.
 */
const RUBRO_ILLUSTRATION: Record<string, IllustrationName> = {
  gastronomia: "comida",
  panaderias: "panaderia",
  kioscos: "kiosco",
  supermercados: "almacen",
  emprendedores: "emprendedores",
  heladerias: "heladeria",
  bebidas: "bebidas",
};

/** Ilustración de cada tipo de comida del inicio; los que no tienen la suya siguen con el emoji. */
const FOOD_ILLUSTRATION: Record<string, IllustrationName> = {
  bebidas: "bebidas",
  postres: "pasteleria",
  pasteleria: "pasteleria",
  helados: "heladeria",
  cafeteria: "cafeteria",
  panaderia: "panaderia",
};

export function foodTypeIllustration(slug: string | undefined): number | undefined {
  const name = slug ? FOOD_ILLUSTRATION[slug] : undefined;
  return name ? illustrations[name] : undefined;
}

export function rubroIllustration(slug: string | undefined): number | undefined {
  const name = slug ? RUBRO_ILLUSTRATION[slug] : undefined;
  return name ? illustrations[name] : undefined;
}

export function rubroEmoji(slug: string | undefined): string {
  return (slug && RUBRO_EMOJI[slug]) || "🏪";
}

export function foodTypeEmoji(slug: string | undefined): string {
  return (slug && FOOD_EMOJI[slug]) || "🍽️";
}

export function categoryIcon(slug: string | undefined): IconName {
  switch (slug) {
    case "gastronomia":
      return "food";
    case "kioscos":
      return "kiosk";
    case "supermercados":
      return "grocery";
    case "emprendedores":
      return "handmade";
    default:
      return "store";
  }
}
