import { unwrap } from "@pedilo/api-client";
import { normalizeSearch, priceSelection } from "@pedilo/domain";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";

import { api } from "@/lib/api";
import { type CartLine, useCart } from "@/lib/cart";

export interface PreviousOrder {
  id: string;
  merchantSlug: string;
  trackingToken: string;
}

/**
 * Volver a pedir lo mismo (ADR 0028): arma el carrito con lo que traía un pedido anterior, revisado
 * contra la carta de hoy (precios, opciones y productos que ya no están), y lo abre.
 */
export function useReorder() {
  const router = useRouter();
  const { cart, loaded: cartLoaded, replaceWith } = useCart();
  const [reorderingId, setReorderingId] = useState<string | null>(null);

  const buildCartFromOrder = async (order: PreviousOrder) => {
    setReorderingId(order.id);
    try {
      const previous = await unwrap(api.GET("/v1/public/orders/{orderId}", {
        params: { path: { orderId: order.id }, header: { "x-order-token": order.trackingToken } },
      }));
      const menu = await unwrap(api.GET("/v1/public/merchants/{slug}", { params: { path: { slug: order.merchantSlug } } }));
      const branch = menu.merchant.branches.find((candidate) => candidate.id === previous.branch.id) ?? menu.merchant.branches[0];
      if (!branch) {
        Alert.alert("No se puede pedir acá", "Este comercio no tiene una sucursal disponible para tomar pedidos.");
        return;
      }

      const products = new Map(menu.sections.flatMap((section) => section.products).map((product) => [product.id, product]));
      const lines: Omit<CartLine, "key">[] = [];
      let unavailable = 0;

      for (const item of previous.items) {
        const productMatches = [...products.values()].filter((candidate) => candidate.name === item.productName);
        const product = (item.productId ? products.get(item.productId) : undefined)
          ?? (productMatches.length === 1 ? productMatches[0] : undefined);
        if (!product) {
          unavailable++;
          continue;
        }

        const modifiers: { modifierId: string; quantity: number }[] = [];
        const savedModifiers: { modifierId: string | null; groupName: string; name: string; quantity: number }[] = item.options;
        let optionsChanged = false;
        for (const saved of savedModifiers) {
          const byId = saved.modifierId
            ? product.modifierGroups.flatMap((group) => group.modifiers).find((modifier) => modifier.id === saved.modifierId)
            : undefined;
          const byName = product.modifierGroups
            .find((group) => normalizeSearch(group.name) === normalizeSearch(saved.groupName))
            ?.modifiers.find((modifier) => normalizeSearch(modifier.name) === normalizeSearch(saved.name));
          const current = byId ?? byName;
          if (!current) {
            optionsChanged = true;
            break;
          }
          modifiers.push({ modifierId: current.id, quantity: saved.quantity });
        }

        const variant = (item.variantId ? product.variants.find((candidate) => candidate.id === item.variantId) : undefined)
          ?? (item.variantName ? product.variants.find((candidate) => candidate.name === item.variantName) : undefined);
        const selection = optionsChanged
          ? { ok: false as const }
          : priceSelection(product, { variantId: variant?.id ?? null, modifiers });
        if (!selection.ok) {
          unavailable++;
          continue;
        }

        lines.push({
          productId: product.id,
          productName: product.name,
          imageUrl: product.imageUrl,
          variantId: selection.variantId,
          variantName: variant?.name ?? null,
          modifiers: modifiers.map(({ modifierId, quantity }) => {
            const current = product.modifierGroups.flatMap((group) => group.modifiers).find((modifier) => modifier.id === modifierId)!;
            return { modifierId, name: current.name, quantity, priceDeltaMinor: current.priceDeltaMinor };
          }),
          quantity: item.quantity,
          unitPriceMinor: selection.unitPriceMinor,
          notes: item.notes,
        });
      }

      if (lines.length === 0) {
        Alert.alert("No se pudo armar el carrito", "Los productos del pedido anterior ya no están disponibles con las mismas opciones.");
        return;
      }

      replaceWith({ merchantSlug: menu.merchant.slug, merchantName: menu.merchant.displayName, branchId: branch.id }, lines);
      router.push("/cart");
      const branchChanged = branch.id !== previous.branch.id;
      if (unavailable > 0 || branchChanged) {
        const details = [
          `${lines.length} ${lines.length === 1 ? "producto quedó" : "productos quedaron"} en el carrito.`,
          unavailable > 0 ? `${unavailable} ${unavailable === 1 ? "producto ya no está" : "productos ya no están"} disponibles con las mismas opciones.` : "",
          branchChanged ? "Usamos la sucursal disponible actualmente." : "",
          "Revisá el carrito, los precios y la forma de entrega antes de confirmar.",
        ].filter(Boolean).join(" ");
        Alert.alert("Revisá el pedido", details);
      }
    } catch {
      Alert.alert("No pudimos repetir el pedido", "Revisá tu conexión e intentá de nuevo.");
    } finally {
      setReorderingId(null);
    }
  };

  const repeatOrder = (order: PreviousOrder) => {
    if (!cartLoaded || reorderingId) return;
    const proceed = () => void buildCartFromOrder(order);
    if (cart?.lines.length) {
      Alert.alert("¿Reemplazar el carrito?", "Pedir de nuevo va a reemplazar los productos que ya tenés cargados.", [
        { text: "Seguir con mi carrito", style: "cancel" },
        { text: "Reemplazar", style: "destructive", onPress: proceed },
      ]);
    } else {
      proceed();
    }
  };

  return { repeatOrder, reorderingId, canReorder: cartLoaded && reorderingId === null };
}
