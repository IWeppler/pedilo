import { ApiError, fieldErrors, type PublicProduct, unwrap } from "@pedilo/api-client";
import {
  addressTitle,
  distanceMeters,
  FAR_FROM_ADDRESS_METERS,
  formatARSWhole,
  type LatLng,
  zonesForDropoff,
} from "@pedilo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { KeyboardAvoidingView, LayoutAnimation, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Text, TextInput } from "@/components/text";
import { categoryIcon, Icon, type IconName } from "@/components/icon";
import { type PayMethod, PaymentPicker } from "@/components/payment-picker";
import { Photo } from "@/components/photo";
import { ProductTile } from "@/components/product-tile";
import { describeSlot, SlotPicker } from "@/components/slot-picker";
import { Button, Centered, Loading } from "@/components/ui";
import { api, useBranchSlots, useCustomerProfile, useMerchantCategories, useMerchantMenu, useOrderQuote } from "@/lib/api";
import { forgetSource, sourceFor } from "@/lib/attribution";
import { onAnalyticsReady, track } from "@/lib/analytics";
import { openCardPayment } from "@/lib/card-payment";
import { type CartLine, useCart } from "@/lib/cart";
import { useDeliveryAddress } from "@/lib/addresses";
import { useRequireAccount } from "@/lib/account";
import { useAuth } from "@/lib/auth";
import { positionIfAllowed } from "@/lib/current-position";
import { etaLabel } from "@/lib/merchant-labels";
import { useMyOrders } from "@/lib/my-orders";
import { useQuickAdd } from "@/lib/quick-add";
import { font, radius, space, type Theme, useTheme } from "@/lib/theme";

const newIdempotencyKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

/** Mensajes para los errores de negocio de POST /v1/public/orders (ADR 0007). */
const REASON_MESSAGES: Record<string, string> = {
  BRANCH_CLOSED: "El comercio cerró hace un momento. Probá más tarde.",
  MERCHANT_PAUSED: "El comercio pausó los pedidos por un rato. Probá en unos minutos.",
  SCHEDULING_DISABLED: "El comercio dejó de aceptar pedidos programados.",
  SCHEDULING_ONLY: "Este comercio solo acepta pedidos programados. Elegí una franja.",
  SLOT_UNAVAILABLE: "Ese horario ya no está disponible. Elegí otro.",
  SLOT_FULL: "Ese horario se llenó. Elegí otro.",
  PAYMENT_METHOD_NOT_AVAILABLE: "El comercio dejó de aceptar ese medio de pago. Elegí otro.",
  PRODUCT_UNAVAILABLE: "Un producto de tu pedido ya no está disponible. Sacalo y probá de nuevo.",
  ITEM_INVALID: "Un producto cambió en el menú. Sacalo y volvé a agregarlo.",
  MIN_ORDER_NOT_MET: "No llegás al pedido mínimo de la zona.",
  PROMOTION_UNAVAILABLE: "La promoción se terminó recién. Revisá el total y confirmá de nuevo.",
  COUPON_INVALID: "Ese cupón no existe en este comercio.",
  COUPON_EXPIRED: "Ese cupón ya venció.",
  COUPON_EXHAUSTED: "Ese cupón ya se agotó.",
  COUPON_ALREADY_USED: "Ya usaste este cupón.",
  COUPON_MIN_NOT_MET: "Tu pedido no llega al mínimo de este cupón.",
  COUPON_NOT_APPLICABLE: "Este cupón no aplica a los productos de tu pedido.",
  PICKUP_NOT_AVAILABLE: "El comercio no acepta retiro en el local.",
  DELIVERY_NOT_AVAILABLE: "El comercio no hace envíos.",
  LOCATION_REQUIRED: "Marcá tu dirección en el mapa para calcular el envío.",
  OUT_OF_ZONE: "Tu dirección queda fuera de la zona de envío del comercio.",
  WRONG_ZONE: "Tu dirección queda en otra zona de envío. Revisá el costo y confirmá de nuevo.",
  AGE_CONFIRMATION_REQUIRED: "Confirmá que sos mayor de 18 para pedir estos productos.",
};

/** Billetes para sugerir con cuánto pagar (en pesos). */
const BILLS = [1_000, 2_000, 5_000, 10_000, 20_000];

/** Montos redondos que cubren el total, para «¿Con cuánto pagás?»: hasta tres. */
function cashSuggestions(totalMinor: number): number[] {
  const out = new Set<number>();
  for (const bill of BILLS) {
    const step = bill * 100;
    const v = Math.ceil(totalMinor / step) * step;
    if (v > totalMinor) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 3);
}

type Row = "zone" | "when" | "cash" | "coupon" | "note" | "recipient";

const PAYMENT: Record<PayMethod, { icon: IconName; label: string; detail: string }> = {
  MERCADO_PAGO: { icon: "card", label: "Tarjeta o Mercado Pago", detail: "Débito, crédito o tu cuenta, sin salir de la app" },
  CASH: { icon: "cash", label: "Efectivo", detail: "" },
  TRANSFER: { icon: "bank", label: "Transferencia", detail: "Al confirmar te mostramos el alias" },
};

const paymentDetail = (m: PayMethod, mode: "PICKUP" | "DELIVERY") =>
  m === "CASH" ? (mode === "PICKUP" ? "Pagás al retirar" : "Pagás al recibir") : PAYMENT[m].detail;

export default function CartScreen() {
  const t = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const live = useCart();
  const { setQuantity, remove, clear } = live;
  // Lo que se acaba de pedir: el carrito ya se vació, pero la pantalla sigue igual hasta que entra la confirmación.
  const [placed, setPlaced] = useState<Pick<typeof live, "cart" | "itemCount" | "subtotalMinor"> | null>(null);
  const { cart, itemCount, subtotalMinor } = placed ?? live;
  const { save } = useMyOrders();
  const menu = useMerchantMenu(cart?.merchantSlug ?? "");
  const categories = useMerchantCategories();

  const branch = menu.data?.merchant.branches.find((b) => b.id === cart?.branchId);
  const [fulfillment, setFulfillment] = useState<"PICKUP" | "DELIVERY" | null>(null);
  const [zoneId, setZoneId] = useState<string | null>(null);
  // Solo se llega con cuenta y perfil completo (ADR 0026): nombre y teléfono salen de ahí. La
  // dirección es la elegida en «¿Desde dónde pedís?» (ADR 0034) y se cambia desde acá.
  const { status: authStatus } = useAuth();
  const profile = useCustomerProfile(authStatus === "signedIn");
  const { selected: address } = useDeliveryAddress();
  const requireAccount = useRequireAccount();
  const farFrom = useFarFromAddress(address?.location ?? null);
  const [notes, setNotes] = useState("");
  const [forSomeoneElse, setForSomeoneElse] = useState(false);
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [error, setError] = useState<string | null>(null);
  const [when, setWhen] = useState<"NOW" | "LATER" | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [payWith, setPayWith] = useState<PayMethod | null>(null);
  // Cupón (ADR 0030): lo que escribe y el que ya aplicó (el que se cotiza y se manda).
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState<string | null>(null);
  // Efectivo (ADR 0037): con cuánto paga; "exact" = justo (sigue al total si cambia).
  const [cashChoice, setCashChoice] = useState<number | "exact" | null>(null);
  const [cashCustom, setCashCustom] = useState("");
  // Productos +18 (ADR 0037): confirmación de edad.
  const [ageOk, setAgeOk] = useState(false);
  // Qué fila de «Entrega y pago» está abierta. `undefined`: todavía no tocó ninguna (se abre sola la que falta).
  const [open, setOpen] = useState<Row | null | undefined>(undefined);

  // Valores efectivos (defaults según lo que ofrece la sucursal).
  const canSchedule = Boolean(branch?.scheduling.enabled);
  const scheduledOnly = Boolean(branch?.scheduling.scheduledOnly);
  const timing = when ?? (branch && canSchedule && (scheduledOnly || !branch.openNow) ? "LATER" : "NOW");
  const payments = menu.data?.merchant.payment;
  // Con Mercado Pago conectado, la tarjeta va primero y elegida (ADR 0071).
  const paymentMethod: PayMethod =
    payWith ?? (payments?.card ? "MERCADO_PAGO" : payments?.cash === false ? (payments.transfer ? "TRANSFER" : "CASH") : "CASH");
  const slots = useBranchSlots(cart?.merchantSlug ?? "", branch?.id, canSchedule && timing === "LATER");
  const mode = fulfillment ?? (branch?.acceptsPickup ? "PICKUP" : branch?.acceptsDelivery ? "DELIVERY" : null);
  // Zonas con radio (ADR 0037): solo valen las que llegan hasta el punto marcado.
  const branchPoint = branch && branch.lat !== null && branch.lng !== null ? { lat: branch.lat, lng: branch.lng } : null;
  const reach = zonesForDropoff(branch?.zones ?? [], branchPoint, address?.location ?? null);
  const zoneChoices = reach.covering;
  const zone = zoneChoices.find((z) => z.id === zoneId) ?? zoneChoices[0];
  const needsPin = mode === "DELIVERY" && Boolean(address) && reach.needsLocation;
  const outOfZone = mode === "DELIVERY" && Boolean(address) && !reach.needsLocation && (branch?.zones.length ?? 0) > 0 && zoneChoices.length === 0;
  const deliveryFee = mode === "DELIVERY" ? (zone?.feeMinor ?? 0) : 0;
  const validPin = address?.location ?? null;
  const belowMinimum = mode === "DELIVERY" && zone ? subtotalMinor < zone.minOrderMinor : false;

  // Cotización (ADR 0030): subtotal, descuento de la promo y total con las reglas de la API.
  const quote = useOrderQuote(
    cart && mode && (!scheduledOnly || Boolean(timing === "LATER" && slot))
      ? {
          merchantSlug: cart.merchantSlug,
          branchId: cart.branchId,
          fulfillmentType: mode,
          ...(mode === "DELIVERY" && zone && { deliveryZoneId: zone.id }),
          ...(timing === "LATER" && slot && { scheduledFor: slot }),
          ...(coupon && { couponCode: coupon }),
          items: cart.lines.map((l) => ({
            productId: l.productId,
            variantId: l.variantId,
            modifiers: l.modifiers.map((m) => ({ modifierId: m.modifierId, quantity: m.quantity })),
            quantity: l.quantity,
          })),
        }
      : null,
  );
  // El cupón solo viaja si la cotización lo aceptó (si no, cortaría el pedido).
  const couponUsable = Boolean(coupon) && !quote.data?.couponError;

  // Para sumar: disponibles y fuera del pedido; primero los de secciones que el pedido no tiene
  // (la bebida o el postre que falta) y, entre esos, los que tienen foto.
  const suggestions = useMemo(() => {
    if (!menu.data || !cart) return [];
    const inCart = new Set(cart.lines.map((l) => l.productId));
    const seen = new Set<string>();
    const pool = menu.data.sections.flatMap((s) => {
      const coveredSection = s.products.some((p) => inCart.has(p.id));
      return s.products
        .filter((p) => p.available && !inCart.has(p.id) && !seen.has(p.id) && seen.add(p.id))
        .map((p) => ({ p, rank: (coveredSection ? 0 : 2) + (p.imageUrl ? 1 : 0) }));
    });
    return pool
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 8)
      .map((x) => x.p);
  }, [menu.data, cart]);
  const quickAdd = useQuickAdd({
    merchantSlug: cart?.merchantSlug ?? "",
    merchantName: cart?.merchantName ?? "",
    branchId: cart?.branchId ?? "",
    open: Boolean(branch?.openNow),
  });

  // Embudo (ADR 0062): abrió el carrito con algo adentro, una vez por visita.
  const viewedCart = cart?.merchantSlug;
  useEffect(() => {
    if (viewedCart) return onAnalyticsReady(() => track("cart_viewed", { merchant_slug: viewedCart, items: itemCount, subtotal_minor: subtotalMinor }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewedCart]);

  const submit = useMutation({
    mutationFn: async () => {
      track("checkout_submitted", {
        merchant_slug: cart!.merchantSlug,
        payment_method: paymentMethod,
        fulfillment: mode!,
        total_minor: quote.data?.totalMinor ?? subtotalMinor,
        scheduled: timing === "LATER",
        has_coupon: couponUsable,
      });
      // Banner u oferta que trajo al cliente a este comercio (ADR 0050), si lo hay.
      const source = await sourceFor(cart!.merchantSlug);
      return unwrap(
        api.POST("/v1/public/orders", {
          params: { header: { "idempotency-key": idempotencyKey } },
          body: {
            merchantSlug: cart!.merchantSlug,
            branchId: cart!.branchId,
            fulfillmentType: mode!,
            ...(mode === "DELIVERY" && {
              deliveryZoneId: zone?.id,
              deliveryAddress: {
                line: address!.line,
                notes: address!.notes,
                location: validPin ? { lat: validPin.lat, lng: validPin.lng } : null,
              },
            }),
            notes: notes.trim() || null,
            ...(mode === "DELIVERY" && forSomeoneElse && {
              recipient: { name: recipientName.trim(), phone: recipientPhone.trim() },
            }),
            ...(couponUsable && { couponCode: coupon }),
            paymentMethod,
            ...(cashPaysWith !== null && !cashShort && { cashPaysWithMinor: cashPaysWith }),
            ...(ageRestricted && { ageConfirmed: ageOk }),
            ...(timing === "LATER" && slot && { scheduledFor: slot }),
            ...(source && { source }),
            items: cart!.lines.map((l) => ({
              productId: l.productId,
              variantId: l.variantId,
              modifiers: l.modifiers.map((m) => ({ modifierId: m.modifierId, quantity: m.quantity })),
              quantity: l.quantity,
              notes: l.notes,
            })),
          },
        }),
      );
    },
    onSuccess: ({ order, trackingToken }) => {
      forgetSource();
      setPlaced({ cart, itemCount, subtotalMinor });
      save({ id: order.id, token: trackingToken, code: order.code, merchantName: order.merchant.name, createdAt: order.createdAt });
      clear();
      void queryClient.invalidateQueries({ queryKey: ["customer", "orders"] });
      // Con efectivo o transferencia el pedido ya está hecho: se celebra al llegar al seguimiento.
      // Con tarjeta se celebra cuando el pago se aprueba (lo ve la pantalla del pedido).
      router.replace({
        pathname: "/order/[id]",
        params: { id: order.id, ...(paymentMethod !== "MERCADO_PAGO" && { celebrate: "1" }) },
      });
      // Con tarjeta el pedido espera el pago: se abre la pantalla de pago enseguida.
      if (paymentMethod === "MERCADO_PAGO") openCardPayment(router, order.id, trackingToken);
    },
    onError: (err) => {
      track("checkout_failed", {
        merchant_slug: cart?.merchantSlug ?? "",
        error_code:
          err instanceof ApiError ? ((err.details as { reason?: string } | undefined)?.reason ?? err.code ?? String(err.status)) : "NETWORK",
      });
      // La sesión venció o falta el registro: se resuelve y el carrito queda como estaba.
      if (err instanceof ApiError && err.status === 401) {
        setError("Tu sesión venció. Entrá de nuevo para confirmar el pedido.");
        router.push({ pathname: "/login", params: { reason: "order" } });
      } else if (err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === "PROFILE_REQUIRED") {
        router.push("/register");
      } else if (err instanceof ApiError && err.code === "CONFLICT") {
        const reason = (err.details as { reason?: string } | undefined)?.reason;
        setError((reason && REASON_MESSAGES[reason]) ?? err.message);
        if (reason === "PROMOTION_UNAVAILABLE" || reason?.startsWith("COUPON_")) void quote.refetch();
        if (reason === "SLOT_FULL" || reason === "SLOT_UNAVAILABLE") {
          setSlot(null);
          void slots.refetch();
        }
      } else if (err instanceof ApiError && err.code === "VALIDATION_ERROR") {
        const fields = Object.keys(fieldErrors(err));
        const labels = fields.map((f) =>
          f.startsWith("recipient") ? "nombre y teléfono de quien recibe" : f.startsWith("cashPaysWithMinor") ? "con cuánto pagás" : f.startsWith("customer.phone") ? "teléfono" : f.startsWith("customer.name") ? "nombre" : f.startsWith("deliveryAddress") ? "dirección" : f,
        );
        setError(`Revisá: ${[...new Set(labels)].join(", ")}.`);
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("No pudimos enviar el pedido. Revisá tu conexión y probá de nuevo.");
      }
    },
  });

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));

  if (!cart) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.background }}>
        <TopBar title="Tu pedido" onBack={back} />
        <Centered>
          <View style={[styles.emptyIcon, { backgroundColor: t.surface }]}>
            <Icon name="cart" size={40} color={t.text} />
          </View>
          <Text style={[styles.emptyTitle, { color: t.text }]}>Tu pedido está vacío</Text>
          <Text style={{ color: t.muted, textAlign: "center" }}>Elegí un comercio y agregá productos.</Text>
          <Button label="Ver comercios" onPress={back} />
        </Centered>
      </SafeAreaView>
    );
  }
  if (menu.isPending) return <Loading />;

  const icon = categoryIcon(categories.data?.find((c) => c.id === menu.data?.merchant.categoryId)?.slug);
  const minFee = branch && branch.zones.length > 0 ? Math.min(...branch.zones.map((z) => z.feeMinor)) : null;
  // Con la cotización de la API (promo incluida); mientras llega, la cuenta local sin descuento.
  const discount = quote.data?.discountMinor ?? 0;
  const total = quote.data ? quote.data.totalMinor : subtotalMinor + deliveryFee;
  // Sin cuenta se arma igual el pedido (ADR 0072): la cuenta se pide al tocar «Confirmar».
  const missing = (mode === "DELIVERY" && !address) || !mode;
  const recipientInvalid = mode === "DELIVERY" && forSomeoneElse && (
    recipientName.trim().length < 2 || !/^[0-9+()\s-]{8,24}$/.test(recipientPhone.trim()) || recipientPhone.replace(/\D/g, "").length < 8
  );
  const timingOk = timing === "LATER" ? Boolean(slot) : Boolean(branch?.openNow);
  const productsById = new Map((menu.data?.sections ?? []).flatMap((s) => s.products).map((p) => [p.id, p]));
  const ageRestricted = cart.lines.some((l) => productsById.get(l.productId)?.ageRestricted);
  const cashPaysWith = paymentMethod !== "CASH" || cashChoice === null ? null : cashChoice === "exact" ? total : cashChoice;
  const cashShort = cashPaysWith !== null && cashPaysWith < total;
  const hasDelivery = Boolean(branch?.acceptsDelivery && branch.zones.length > 0);
  const prepMinutes = menu.data?.merchant.prepMinutes ?? null;
  const eta =
    prepMinutes == null
      ? null
      : mode === "DELIVERY"
        ? `Llega en ${etaLabel({ prepMinutes, acceptsDelivery: true })}`
        : `Listo en ${prepMinutes} min`;
  const expanded = open === undefined ? (timing === "LATER" && !slot ? "when" : null) : open;
  const toggle = (row: Row | null) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen(row === null || row === expanded ? null : row);
  };
  const paymentOptions = (["MERCADO_PAGO", "CASH", "TRANSFER"] as const)
    .filter((m) => (m === "CASH" ? (payments?.cash ?? true) : m === "TRANSFER" ? payments?.transfer : payments?.card))
    .map((m) => ({ method: m, icon: PAYMENT[m].icon, label: PAYMENT[m].label, detail: mode ? paymentDetail(m, mode) : PAYMENT[m].detail }));
  const couponApplied =
    Boolean(coupon) && couponUsable && (quote.data?.promotion?.code === coupon || quote.data?.platformPromotion?.code === coupon);
  const platformDiscount = quote.data?.platformDiscountMinor ?? 0;
  const applyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCoupon(code);
    toggle(null);
  };
  const openProduct = (p: PublicProduct) =>
    router.push({ pathname: "/product/[slug]/[productId]", params: { slug: cart.merchantSlug, productId: p.id } });
  const canSubmit =
    !missing && !recipientInvalid && !needsPin && !outOfZone && !belowMinimum && timingOk && (!ageRestricted || ageOk) && !cashShort && !submit.isPending && !submit.isSuccess;
  // Por qué no se puede confirmar todavía, en una línea pegada al botón (null mientras carga el perfil).
  const blocker = !branch
    ? null
    : !mode
      ? "El comercio no está tomando pedidos por ahora."
      : mode === "DELIVERY" && !address
        ? "Agregá la dirección de entrega."
        : recipientInvalid
          ? "Completá el nombre y un teléfono válido de quien recibe."
        : needsPin
          ? "Marcá tu dirección en el mapa para calcular el envío."
          : outOfZone
            ? "Tu dirección queda fuera de la zona de envío."
            : belowMinimum && zone
          ? `Te faltan ${formatARSWhole(zone.minOrderMinor - subtotalMinor)} para el mínimo de envío.`
          : timing === "LATER" && !slot
            ? "Elegí un horario."
            : timing === "NOW" && !branch.openNow
              ? menu.data?.merchant.paused
                ? canSchedule
                  ? "El comercio pausó los pedidos por un rato. Podés programarlo."
                  : "El comercio pausó los pedidos por un rato. Probá en unos minutos."
                : canSchedule
                  ? "El comercio está cerrado ahora. Programá el pedido."
                  : "El comercio está cerrado ahora."
              : ageRestricted && !ageOk
                ? "Confirmá que sos mayor de 18."
                : cashShort
                  ? "Con ese monto no llegás al total: elegí otro."
                  : null;

  return (
    <SafeAreaView edges={["top", "bottom"]} style={[styles.screen, { backgroundColor: t.background }]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <TopBar title="Tu pedido" onBack={back} />
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {/* Comercio */}
          <View style={styles.merchant}>
            <View style={[styles.merchantIcon, { backgroundColor: t.surface }]}>
              <Photo
                small
                url={menu.data?.merchant.logoUrl}
                style={StyleSheet.absoluteFill}
                fallback={<Icon name={icon} size={22} color={t.text} />}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.merchantName, { color: t.text }]} numberOfLines={1}>
                {cart.merchantName}
              </Text>
              <Text style={[styles.meta, { color: t.muted }]}>
                {itemCount === 1 ? "1 producto" : `${itemCount} productos`}
              </Text>
            </View>
          </View>

          {/* Envío o retiro: va antes que los productos porque cambia el costo y el mínimo */}
          {branch && branch.acceptsPickup && hasDelivery && (
            <Segmented
              value={mode}
              onChange={setFulfillment}
              options={[
                { value: "DELIVERY", label: "Envío", detail: minFee === 0 ? "Gratis" : `desde ${formatARSWhole(minFee ?? 0)}` },
                { value: "PICKUP", label: "Retiro", detail: "Sin costo" },
              ]}
            />
          )}
          {/* Con horarios programables, el tiempo va en la fila «Cuándo» */}
          {eta && !canSchedule && branch?.openNow && (
            <View style={styles.etaRow}>
              <Icon name="clock" size={16} color={t.muted} />
              <Text style={[styles.meta, { color: t.text }]}>{eta}</Text>
            </View>
          )}

          {/* Productos */}
          <Card t={t}>
            {cart.lines.map((l, i) => (
              <LineRow
                key={l.key}
                line={l}
                icon={icon}
                last={i === cart.lines.length - 1}
                editable={isEditable(l, productsById.get(l.productId))}
                onDecrease={() => (l.quantity === 1 ? remove(l.key) : setQuantity(l.key, l.quantity - 1))}
                onIncrease={() => setQuantity(l.key, Math.min(50, l.quantity + 1))}
                onEdit={() =>
                  router.push({
                    pathname: "/product/[slug]/[productId]",
                    params: { slug: cart.merchantSlug, productId: l.productId, lineKey: l.key },
                  })
                }
              />
            ))}
          </Card>

          {/* Para sumar: productos del mismo comercio que no están en el pedido */}
          {suggestions.length >= 2 && (
            <>
              <SectionTitle t={t}>¿Le sumás algo?</SectionTitle>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.suggestScroll} contentContainerStyle={styles.suggestRow}>
                {suggestions.map((p) => (
                  <ProductTile
                    key={p.id}
                    product={p}
                    offers={menu.data?.offers ?? []}
                    icon={icon}
                    onOpen={() => openProduct(p)}
                    onAdd={() => {
                      if (quickAdd(p)) return true;
                      openProduct(p);
                      return false;
                    }}
                  />
                ))}
              </ScrollView>
            </>
          )}

          {/* Cómo paga (ADR 0071): tarjetas que se deslizan, con la tarjeta primero */}
          {branch && mode && paymentOptions.length > 0 && (
            <>
              <SectionTitle t={t}>¿Cómo querés pagar?</SectionTitle>
              <PaymentPicker options={paymentOptions} value={paymentMethod} onChange={setPayWith} bleed={space.lg} />
              {paymentMethod === "CASH" && (
                <Card t={t} tone="cash">
                {paymentMethod === "CASH" && (
                  <DetailRow
                    icon="cash"
                    title={cashPaysWith === null ? "¿Con cuánto pagás?" : `Pagás con ${formatARSWhole(cashPaysWith)}`}
                    detail={
                      cashShort
                        ? "No alcanza para el total: elegí otro monto"
                        : cashPaysWith === null
                          ? "Opcional: así te llevan el vuelto"
                          : cashPaysWith === total
                            ? "Justo, sin vuelto"
                            : `Vuelto ${formatARSWhole(cashPaysWith - total)}`
                    }
                    detailTone={cashShort ? "danger" : undefined}
                    action={cashPaysWith === null ? "Elegir" : "Cambiar"}
                    actionLabel="Con cuánto pagás en efectivo"
                    expanded={expanded === "cash"}
                    onAction={() => toggle("cash")}
                  >
                    {expanded === "cash" && (
                      <>
                        <View style={styles.chipRow}>
                          {[{ key: "exact", label: "Justo", value: "exact" as const }, ...cashSuggestions(total).map((v) => ({ key: String(v), label: formatARSWhole(v), value: v }))].map(
                            (c) => {
                              const selected = cashChoice === c.value;
                              return (
                                <Pressable
                                  key={c.key}
                                  accessibilityRole="radio"
                                  accessibilityState={{ checked: selected }}
                                  onPress={() => {
                                    setCashChoice(c.value);
                                    toggle(null);
                                  }}
                                  style={[styles.chip, { backgroundColor: selected ? t.primary : t.background }]}
                                >
                                  <Text style={[styles.chipText, { color: selected ? t.primaryText : t.text }]}>{c.label}</Text>
                                </Pressable>
                              );
                            },
                          )}
                        </View>
                        <View style={styles.couponRow}>
                          <TextInput
                            value={cashCustom}
                            onChangeText={setCashCustom}
                            placeholder="Otro monto"
                            placeholderTextColor={t.muted}
                            accessibilityLabel="Otro monto en pesos"
                            keyboardType="number-pad"
                            returnKeyType="done"
                            style={[styles.input, { flex: 1, backgroundColor: t.background, color: t.text }]}
                          />
                          <Pressable
                            accessibilityRole="button"
                            disabled={!cashCustom.replace(/\D/g, "")}
                            onPress={() => {
                              setCashChoice(Number(cashCustom.replace(/\D/g, "")) * 100);
                              toggle(null);
                            }}
                            style={[styles.couponApply, { backgroundColor: t.primary, opacity: cashCustom.replace(/\D/g, "") ? 1 : 0.4 }]}
                          >
                            <Text style={{ color: t.primaryText, fontWeight: "700" }}>Usar</Text>
                          </Pressable>
                        </View>
                      </>
                    )}
                  </DetailRow>
                )}
                </Card>
              )}
            </>
          )}

          {/* Entrega: una fila por dato, con «Cambiar» que abre las opciones en el lugar */}
          {branch && mode && (
            <>
              <SectionTitle t={t}>Entrega</SectionTitle>
              <Card t={t}>
                {mode === "PICKUP" && <DetailRow icon="pickup" title={`Retirás en ${branch.addressLine}`} detail={branch.addressNotes} />}

                {mode === "DELIVERY" &&
                  (address ? (
                    <DetailRow
                      icon="location"
                      title={`${addressTitle(address)} · ${address.line}`}
                      detail={address.notes || "Sin indicaciones"}
                      action="Cambiar"
                      actionLabel="Cambiar desde dónde pedís"
                      onAction={() => router.push("/address")}
                    >
                      {farFrom !== null && (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => router.push("/address")}
                          style={[styles.farNotice, { backgroundColor: t.accentSoft }]}
                        >
                          <Icon name="warning" size={18} color={t.accent} />
                          <Text style={[styles.meta, { color: t.text, flex: 1 }]}>
                            Estás a {formatDistance(farFrom)} de {addressTitle(address).toLowerCase()}. ¿Pedís desde otro lado?
                          </Text>
                        </Pressable>
                      )}
                    </DetailRow>
                  ) : (
                    <DetailRow
                      icon="location"
                      title="¿Adónde te lo llevamos?"
                      detail="Falta la dirección de entrega"
                      detailTone="danger"
                      action="Agregar"
                      actionLabel="Agregar dirección de entrega"
                      onAction={() => router.push("/address")}
                    />
                  ))}

                {needsPin && address && (
                  <DetailRow
                    icon="delivery"
                    title="Marcá tu casa en el mapa"
                    detail="Lo necesitamos para calcular el envío"
                    detailTone="danger"
                    action="Marcar"
                    actionLabel="Marcar la dirección en el mapa"
                    onAction={() => router.push({ pathname: "/address-edit", params: { id: address.id } })}
                  />
                )}

                {outOfZone && (
                  <DetailRow
                    icon="delivery"
                    title="Tu dirección queda fuera de la zona de envío"
                    detail={branch.acceptsPickup ? "Elegí otra dirección o retiralo en el local" : "Elegí otra dirección"}
                    detailTone="danger"
                    action="Cambiar"
                    actionLabel="Cambiar desde dónde pedís"
                    onAction={() => router.push("/address")}
                  >
                    {branch.acceptsPickup && (
                      <Pressable accessibilityRole="button" onPress={() => setFulfillment("PICKUP")} hitSlop={8} style={styles.inlineAction}>
                        <Text style={[styles.rowAction, { color: t.text }]}>Retirar en el local, sin costo</Text>
                      </Pressable>
                    )}
                  </DetailRow>
                )}

                {mode === "DELIVERY" && (
                  <DetailRow
                    icon="person"
                    title="¿Quién recibe?"
                    detail={forSomeoneElse ? [recipientName.trim(), recipientPhone.trim()].filter(Boolean).join(" · ") || "Completá sus datos" : "Yo"}
                    action="Cambiar"
                    actionLabel="Cambiar quién recibe el pedido"
                    expanded={expanded === "recipient"}
                    onAction={() => toggle("recipient")}
                  >
                    {expanded === "recipient" && (
                      <View style={{ gap: space.sm }}>
                        <OptionRow label="Yo" selected={!forSomeoneElse} onPress={() => setForSomeoneElse(false)} />
                        <OptionRow label="Otra persona" selected={forSomeoneElse} onPress={() => setForSomeoneElse(true)} />
                        {forSomeoneElse && (
                          <>
                            <TextInput value={recipientName} onChangeText={setRecipientName} placeholder="Nombre de quien recibe"
                              accessibilityLabel="Nombre de quien recibe" maxLength={100} autoCapitalize="words"
                              placeholderTextColor={t.muted} style={[styles.input, { backgroundColor: t.background, color: t.text }]} />
                            <TextInput value={recipientPhone} onChangeText={setRecipientPhone} placeholder="Teléfono de quien recibe"
                              accessibilityLabel="Teléfono de quien recibe" maxLength={24} keyboardType="phone-pad"
                              placeholderTextColor={t.muted} style={[styles.input, { backgroundColor: t.background, color: t.text }]} />
                            <Text style={[styles.meta, { color: t.muted }]}>El repartidor va a contactar a esta persona para entregar el pedido.</Text>
                          </>
                        )}
                      </View>
                    )}
                  </DetailRow>
                )}

                {mode === "DELIVERY" && zone && !needsPin && (
                  <DetailRow
                    icon="delivery"
                    title={`Envío ${zone.feeMinor === 0 ? "gratis" : formatARSWhole(zone.feeMinor)}`}
                    detail={[branch.zones.length > 1 ? zone.name : null, zone.description].filter(Boolean).join(" · ") || null}
                    action={zoneChoices.length > 1 ? "Cambiar" : undefined}
                    actionLabel="Cambiar zona de envío"
                    expanded={expanded === "zone"}
                    onAction={() => toggle("zone")}
                  >
                    {expanded === "zone" &&
                      zoneChoices.map((z) => (
                        <OptionRow
                          key={z.id}
                          label={z.name}
                          detail={z.description}
                          trailing={z.feeMinor === 0 ? "Gratis" : formatARSWhole(z.feeMinor)}
                          selected={zone.id === z.id}
                          onPress={() => {
                            setZoneId(z.id);
                            toggle(null);
                          }}
                        />
                      ))}
                  </DetailRow>
                )}

                {canSchedule && (
                  <DetailRow
                    icon={timing === "NOW" ? "bolt" : "calendar"}
                    title={
                      scheduledOnly
                        ? slot ? describeSlot(slot, branch.timezone) : "Solo programados"
                        : timing === "NOW" ? "Lo antes posible" : slot ? describeSlot(slot, branch.timezone) : "Programar"
                    }
                    detail={
                      scheduledOnly
                        ? slot ? "Pedido programado" : "Elegí una franja"
                        : timing === "NOW" ? eta : slot ? "Pedido programado" : "Elegí un horario"
                    }
                    detailTone={timing === "LATER" && !slot ? "danger" : undefined}
                    action="Cambiar"
                    actionLabel="Cambiar cuándo lo recibís"
                    expanded={expanded === "when"}
                    onAction={() => toggle("when")}
                  >
                    {expanded === "when" && (
                      <>
                        {branch.openNow && !scheduledOnly && (
                          <OptionRow
                            label="Lo antes posible"
                            detail={eta}
                            selected={timing === "NOW"}
                            onPress={() => {
                              setWhen("NOW");
                              toggle(null);
                            }}
                          />
                        )}
                        <OptionRow
                          label={scheduledOnly ? "Elegí una franja" : "Programar"}
                          detail={scheduledOnly ? "Este comercio solo recibe pedidos programados" : "Elegí día y horario"}
                          selected={timing === "LATER"}
                          onPress={() => setWhen("LATER")}
                        />
                        {timing === "LATER" &&
                          (slots.data ? (
                            <SlotPicker
                              data={slots.data}
                              value={slot}
                              onChange={(s) => {
                                setSlot(s);
                                toggle(null);
                              }}
                            />
                          ) : slots.isError ? (
                            <Text style={[styles.meta, { color: t.danger }]}>No pudimos cargar los horarios. Probá de nuevo.</Text>
                          ) : (
                            <Text style={[styles.meta, { color: t.muted }]}>Cargando horarios…</Text>
                          ))}
                      </>
                    )}
                  </DetailRow>
                )}

                {ageRestricted && (
                  <DetailRow icon="warning" title="Productos para mayores de 18" detail="Al recibirlo te pueden pedir el DNI.">
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: ageOk }}
                      onPress={() => setAgeOk((v) => !v)}
                      style={styles.checkRow}
                    >
                      <View style={[styles.checkBox, { borderColor: ageOk ? t.primary : t.border, backgroundColor: ageOk ? t.primary : t.background }]}>
                        {ageOk && <Icon name="check" size={14} color={t.primaryText} />}
                      </View>
                      <Text style={[styles.infoText, { color: t.text, flex: 1 }]}>Confirmo que soy mayor de 18 años</Text>
                    </Pressable>
                  </DetailRow>
                )}

                <DetailRow
                  icon="ticket"
                  title={couponApplied ? `Cupón ${coupon}` : "¿Tenés un cupón?"}
                  detail={
                    couponApplied
                      ? "Aplicado"
                      : coupon && quote.data?.couponError
                        ? (REASON_MESSAGES[quote.data.couponError.reason] ?? quote.data.couponError.message)
                        : coupon && quote.data?.couponOutdone
                          ? "Este pedido ya tiene un descuento mayor: dejamos ese."
                          : null
                  }
                  detailTone={couponApplied ? "success" : coupon && quote.data?.couponError ? "danger" : undefined}
                  action={couponApplied ? "Quitar" : "Agregar"}
                  actionLabel={couponApplied ? "Quitar cupón" : "Agregar cupón"}
                  expanded={expanded === "coupon"}
                  onAction={() => {
                    if (couponApplied) {
                      setCoupon(null);
                      setCouponInput("");
                    } else toggle("coupon");
                  }}
                >
                  {expanded === "coupon" && (
                    <View style={styles.couponRow}>
                      <TextInput
                        value={couponInput}
                        onChangeText={setCouponInput}
                        placeholder="Código del cupón"
                        placeholderTextColor={t.muted}
                        accessibilityLabel="Código del cupón"
                        autoCapitalize="characters"
                        autoCorrect={false}
                        autoFocus
                        returnKeyType="done"
                        onSubmitEditing={applyCoupon}
                        style={[styles.input, { flex: 1, backgroundColor: t.background, color: t.text }]}
                      />
                      <Pressable
                        accessibilityRole="button"
                        disabled={!couponInput.trim()}
                        onPress={applyCoupon}
                        style={[styles.couponApply, { backgroundColor: t.primary, opacity: couponInput.trim() ? 1 : 0.4 }]}
                      >
                        <Text style={{ color: t.primaryText, fontWeight: "700" }}>Aplicar</Text>
                      </Pressable>
                    </View>
                  )}
                </DetailRow>

                <DetailRow
                  icon="note"
                  title="Nota para el comercio"
                  detail={notes.trim() || "Opcional"}
                  action={notes.trim() ? "Editar" : "Agregar"}
                  actionLabel="Nota para el comercio"
                  expanded={expanded === "note"}
                  onAction={() => toggle("note")}
                  last={!profile.data}
                >
                  {expanded === "note" && (
                    <TextInput
                      value={notes}
                      onChangeText={setNotes}
                      placeholder="Por ejemplo: traer cambio de $10.000"
                      placeholderTextColor={t.muted}
                      accessibilityLabel="Nota para el comercio"
                      autoFocus
                      multiline
                      maxLength={200}
                      style={[styles.input, styles.noteInput, { backgroundColor: t.background, color: t.text }]}
                    />
                  )}
                </DetailRow>

                {profile.data && <DetailRow icon="person" title={`A nombre de ${profile.data.displayName}`} detail={profile.data.phone} last />}
              </Card>
            </>
          )}

          {/* Resumen */}
          <SectionTitle t={t}>Resumen</SectionTitle>
          <Card t={t} padded>
            <SummaryRow label="Productos" value={formatARSWhole(subtotalMinor)} />
            {/* Envío gratis del comercio: se ve en la fila del envío, no como otro descuento. */}
            {discount > 0 && quote.data?.promotion && !quote.data.promotion.freeDelivery && (
              <SummaryRow
                label={quote.data.promotion.code ? `Cupón ${quote.data.promotion.code}` : quote.data.promotion.title}
                value={`−${formatARSWhole(discount)}`}
                tone="success"
              />
            )}
            {mode === "DELIVERY" &&
              (quote.data?.promotion?.freeDelivery ? (
                <SummaryRow label={`Envío (${quote.data.promotion.title})`} value="Gratis" tone="success" />
              ) : (
                <SummaryRow label="Envío" value={deliveryFee === 0 ? "Gratis" : formatARSWhole(deliveryFee)} />
              ))}
            {platformDiscount > 0 && quote.data?.platformPromotion && (
              <SummaryRow
                label={quote.data.platformPromotion.code ? `Cupón ${quote.data.platformPromotion.code}` : `${quote.data.platformPromotion.title} (Voyya)`}
                value={`−${formatARSWhole(platformDiscount)}`}
                tone="success"
              />
            )}
            {/* Tarifa de Voyya (ADR 0049): a la vista, nunca escondida en el total. */}
            {(quote.data?.serviceFeeMinor ?? 0) > 0 && (
              <SummaryRow label="Tarifa de servicio" value={formatARSWhole(quote.data!.serviceFeeMinor)} />
            )}
            <View style={[styles.divider, { backgroundColor: t.border }]} />
            <SummaryRow label="Total" value={formatARSWhole(total)} strong />
          </Card>
        </ScrollView>

        <View style={styles.footer}>
          {(error || blocker) && (
            <View style={styles.footerStatus} accessibilityLiveRegion="polite">
              <Icon name="warning" size={16} color={error ? t.danger : t.muted} />
              <Text style={[styles.footerStatusText, { color: error ? t.danger : t.text }]}>{error ?? blocker}</Text>
            </View>
          )}
          {discount > 0 && (
            <View style={styles.savings}>
              <Text style={[styles.savingsText, { color: t.success }]}>Ahorrás {formatARSWhole(discount)}</Text>
              <Text style={[styles.meta, { color: t.muted, textDecorationLine: "line-through" }]}>{formatARSWhole(total + discount)}</Text>
            </View>
          )}
          <Pressable
            onPress={() => {
              setError(null);
              if (requireAccount("order")) submit.mutate();
            }}
            disabled={!canSubmit}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSubmit }}
            style={({ pressed }) => [styles.confirm, { backgroundColor: t.primary, opacity: !canSubmit ? 0.4 : pressed ? 0.85 : 1 }]}
          >
            <Text style={[styles.confirmText, { color: t.primaryText }]}>{submit.isPending || submit.isSuccess ? "Enviando…" : paymentMethod === "MERCADO_PAGO" ? "Pagar" : "Confirmar pedido"}</Text>
            <Text style={[styles.confirmText, { color: t.primaryText }]}>{formatARSWhole(total)}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Piezas
// ---------------------------------------------------------------------------

function TopBar({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.topBar}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Volver"
        onPress={onBack}
        hitSlop={8}
        style={[styles.backButton, { backgroundColor: t.surface }]}
      >
        <Icon name="back" size={20} color={t.text} />
      </Pressable>
      <Text style={[styles.topTitle, { color: t.text }]}>{title}</Text>
      <View style={styles.backButton} />
    </View>
  );
}

/**
 * «Editar» solo cuando hay algo para cambiar: el producto tiene variantes u opciones, o la línea ya
 * trae una elección o una aclaración. Un alfajor o una gaseosa solo cambian de cantidad.
 */
function isEditable(l: CartLine, product: PublicProduct | undefined): boolean {
  if (l.variantId || l.modifiers.length > 0 || l.notes) return true;
  return product ? product.variants.length > 0 || product.modifierGroups.length > 0 : false;
}

function SectionTitle({ t, children }: { t: Theme; children: ReactNode }) {
  return <Text style={[styles.section, { color: t.text }]}>{children}</Text>;
}

/** `tone="cash"`: el recuadro del efectivo, en verde (ADR 0073). */
function Card({ t, padded, tone, children }: { t: Theme; padded?: boolean; tone?: "cash"; children: ReactNode }) {
  return <View style={[styles.card, padded && styles.cardPadded, { backgroundColor: tone === "cash" ? t.successBg : t.surface }]}>{children}</View>;
}

function LineRow({
  line: l,
  icon,
  last,
  editable,
  onDecrease,
  onIncrease,
  onEdit,
}: {
  line: CartLine;
  icon: IconName;
  last: boolean;
  editable: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
  onEdit: () => void;
}) {
  const t = useTheme();
  return (
    <View style={[styles.line, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}>
      <View style={[styles.thumb, { backgroundColor: t.background }]}>
        <Photo small url={l.imageUrl} style={StyleSheet.absoluteFill} fallback={<Icon name={icon} size={24} color={t.muted} />} />
      </View>
      <View style={styles.lineBody}>
        <Text style={[styles.lineName, { color: t.text }]}>
          {l.productName}
          {l.variantName ? ` (${l.variantName})` : ""}
        </Text>
        {l.modifiers.length > 0 && (
          <Text style={[styles.meta, { color: t.muted }]}>
            {l.modifiers.map((m) => `${m.quantity > 1 ? `${m.quantity}× ` : ""}${m.name}`).join(", ")}
          </Text>
        )}
        {l.notes && <Text style={[styles.meta, { color: t.muted, fontStyle: "italic" }]}>«{l.notes}»</Text>}
        {editable && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Editar ${l.productName}`} onPress={onEdit} hitSlop={8} style={styles.lineEdit}>
            <Text style={[styles.rowAction, { color: t.text }]}>Editar</Text>
          </Pressable>
        )}
        <View style={styles.lineFooter}>
          <Text style={[styles.linePrice, { color: t.text }]}>{formatARSWhole(l.unitPriceMinor * l.quantity)}</Text>
          <View style={[styles.qty, { backgroundColor: t.surface }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={l.quantity === 1 ? `Quitar ${l.productName}` : `Uno menos de ${l.productName}`}
              onPress={onDecrease}
              style={[styles.qtyBtn, { backgroundColor: t.card }]}
              hitSlop={6}
            >
              <Icon name={l.quantity === 1 ? "trash" : "remove"} size={16} color={l.quantity === 1 ? t.danger : t.text} />
            </Pressable>
            <Text style={[styles.qtyValue, { color: t.text }]}>{l.quantity}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Uno más de ${l.productName}`}
              onPress={onIncrease}
              style={[styles.qtyBtn, { backgroundColor: t.primary }]}
              hitSlop={6}
            >
              <Icon name="add" size={16} color={t.primaryText} />
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

/** Selector de dos o tres opciones excluyentes (envío o retiro), con el costo debajo de cada una. */
function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T | null;
  options: { value: T; label: string; detail: string }[];
  onChange: (v: T) => void;
}) {
  const t = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: t.surface }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${o.label}, ${o.detail}`}
            onPress={() => onChange(o.value)}
            style={[styles.segment, selected && { backgroundColor: t.primary }]}
          >
            <Text style={[styles.segmentLabel, { color: selected ? t.primaryText : t.text }]}>{o.label}</Text>
            <Text style={[styles.segmentDetail, { color: selected ? t.primaryText : t.muted, opacity: selected ? 0.8 : 1 }]}>{o.detail}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Un dato del pedido: ícono, valor y, si se puede cambiar, la acción a la derecha. Las opciones
 * se abren debajo, en el mismo lugar (`children`), y la acción pasa a «Listo».
 */
function DetailRow({
  icon,
  title,
  detail,
  detailTone,
  action,
  actionLabel,
  onAction,
  expanded,
  last,
  children,
}: {
  icon: IconName;
  title: string;
  detail?: string | null;
  detailTone?: "danger" | "success";
  action?: string;
  actionLabel?: string;
  onAction?: () => void;
  expanded?: boolean;
  last?: boolean;
  children?: ReactNode;
}) {
  const t = useTheme();
  const detailColor = detailTone === "danger" ? t.danger : detailTone === "success" ? t.success : t.muted;
  return (
    <View style={[styles.detailRow, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}>
      <View style={styles.detailHead}>
        <Icon name={icon} size={20} color={t.text} />
        <View style={styles.detailText}>
          <Text style={[styles.detailTitle, { color: t.text }]}>{title}</Text>
          {detail ? <Text style={[styles.meta, { color: detailColor }]}>{detail}</Text> : null}
        </View>
        {action && onAction && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel ?? action}
            accessibilityState={expanded === undefined ? undefined : { expanded }}
            onPress={onAction}
            hitSlop={8}
          >
            <Text style={[styles.rowAction, { color: t.text }]}>{expanded ? "Listo" : action}</Text>
          </Pressable>
        )}
      </View>
      {children ? <View style={styles.detailBody}>{children}</View> : null}
    </View>
  );
}

function OptionRow({
  label,
  detail,
  trailing,
  selected,
  onPress,
}: {
  label: string;
  detail?: string | null;
  trailing?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress} style={styles.option}>
      <View style={[styles.radio, { borderColor: selected ? t.primary : t.border }]}>
        {selected && <View style={[styles.radioDot, { backgroundColor: t.primary }]} />}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.infoText, { color: t.text, fontWeight: selected ? "700" : "500" }]}>{label}</Text>
        {detail ? <Text style={[styles.meta, { color: t.muted }]}>{detail}</Text> : null}
      </View>
      {trailing && <Text style={[styles.infoText, { color: t.text }]}>{trailing}</Text>}
    </Pressable>
  );
}

function SummaryRow({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "success" }) {
  const t = useTheme();
  const color = tone === "success" ? t.success : t.text;
  const style = { color, fontSize: strong ? 18 : 15, fontWeight: strong ? ("800" as const) : tone ? ("600" as const) : ("400" as const) };
  return (
    <View style={styles.summaryRow}>
      <Text style={[style, !strong && !tone && { color: t.muted }]}>{label}</Text>
      <Text style={style}>{value}</Text>
    </View>
  );
}

/**
 * Distancia entre el GPS y la dirección elegida, si supera FAR_FROM_ADDRESS_METERS (ADR 0034). Solo
 * con el permiso de ubicación ya dado: el checkout nunca lo pide.
 */
function useFarFromAddress(target: LatLng | null): number | null {
  // Se guarda para qué punto se midió: al cambiar de dirección, la medición vieja deja de valer.
  const [far, setFar] = useState<{ key: string; meters: number } | null>(null);
  const lat = target?.lat;
  const lng = target?.lng;
  const key = `${lat},${lng}`;
  useEffect(() => {
    if (lat === undefined || lng === undefined) return;
    let cancelled = false;
    void positionIfAllowed().then((here) => {
      if (cancelled || !here) return;
      const meters = distanceMeters(here, { lat, lng });
      setFar(meters > FAR_FROM_ADDRESS_METERS ? { key: `${lat},${lng}`, meters } : null);
    });
    return () => {
      cancelled = true;
    };
  }, [lat, lng]);
  return far && far.key === key && lat !== undefined ? far.meters : null;
}

const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`);

const styles = StyleSheet.create({
  farNotice: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.md, padding: space.sm },
  couponRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  couponApply: { borderRadius: radius.md, paddingHorizontal: space.lg, height: 46, alignItems: "center", justifyContent: "center" },
  screen: { flex: 1 },
  content: { padding: space.lg, paddingTop: space.sm, gap: space.md, paddingBottom: space.xl },

  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space.lg, paddingVertical: space.sm },
  backButton: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  topTitle: { fontFamily: font.display, fontSize: 18, fontWeight: "700" },

  etaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: -space.xs },
  segmented: { flexDirection: "row", borderRadius: radius.pill, padding: 4 },
  segment: { flex: 1, alignItems: "center", borderRadius: radius.pill, paddingVertical: 7 },
  segmentLabel: { fontFamily: font.display, fontSize: 15, fontWeight: "700" },
  segmentDetail: { fontSize: 12 },

  suggestScroll: { marginHorizontal: -space.lg, flexGrow: 0 },
  suggestRow: { paddingHorizontal: space.lg, gap: space.md },

  detailRow: { paddingVertical: space.md, gap: space.sm },
  detailHead: { flexDirection: "row", alignItems: "center", gap: space.md },
  detailText: { flex: 1, gap: 2 },
  detailTitle: { fontSize: 15, fontWeight: "600" },
  detailBody: { paddingLeft: 20 + space.md, gap: space.xs },
  rowAction: { fontSize: 14, fontWeight: "700", textDecorationLine: "underline" },
  option: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  noteInput: { minHeight: 72, textAlignVertical: "top" },
  inlineAction: { alignSelf: "flex-start", paddingVertical: 2 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: { borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 8 },
  chipText: { fontSize: 14, fontWeight: "700" },
  checkRow: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.xs },
  checkBox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: "center", justifyContent: "center" },

  emptyIcon: { width: 88, height: 88, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  emptyTitle: { fontFamily: font.display, fontSize: 20, fontWeight: "700" },

  merchant: { flexDirection: "row", alignItems: "center", gap: space.md },
  merchantIcon: { width: 44, height: 44, borderRadius: radius.sm, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  merchantName: { fontFamily: font.display, fontSize: 17, fontWeight: "700" },
  meta: { fontSize: 13 },

  card: { borderRadius: radius.lg, paddingHorizontal: space.md },
  cardPadded: { paddingVertical: space.md, gap: space.md },

  line: { flexDirection: "row", gap: space.md, paddingVertical: space.md },
  thumb: { width: 56, height: 56, borderRadius: radius.md, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  lineBody: { flex: 1, gap: 2 },
  lineEdit: { alignSelf: "flex-start", marginTop: 2 },
  lineName: { fontSize: 15, fontWeight: "700" },
  lineFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space.xs },
  linePrice: { fontFamily: font.display, fontSize: 15, fontWeight: "700" },
  qty: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.pill, padding: 4 },
  qtyBtn: { width: 28, height: 28, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  qtyValue: { fontSize: 15, fontWeight: "700", minWidth: 18, textAlign: "center" },

  section: { fontFamily: font.display, fontSize: 18, fontWeight: "700", marginTop: space.sm },

  infoText: { fontSize: 15 },
  radio: { width: 22, height: 22, borderRadius: radius.pill, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: radius.pill },

  input: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16 },

  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  divider: { height: StyleSheet.hairlineWidth },

  // Sin caja: el botón solo sobre el fondo, un poco separado del borde de abajo.
  footer: { paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg, gap: space.sm },
  footerStatus: { flexDirection: "row", alignItems: "center", gap: space.sm },
  footerStatusText: { fontSize: 14, fontWeight: "600", flex: 1 },
  savings: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingHorizontal: space.xl },
  savingsText: { fontFamily: font.display, fontSize: 15, fontWeight: "700" },
  confirm: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    height: 54,
  },
  confirmText: { fontFamily: font.display, fontSize: 16, fontWeight: "700" },
});
