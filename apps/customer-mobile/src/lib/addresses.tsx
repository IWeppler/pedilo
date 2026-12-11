import { unwrap } from "@pedilo/api-client";
import type { AddressLabel, LatLng } from "@pedilo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { api, useCustomerProfile } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { kv } from "@/lib/storage";

/**
 * Direcciones del cliente (ADR 0034) y desde cuál pide ahora («¿Desde dónde pedís?»). La elegida
 * se recuerda en el teléfono; si se borró, se usa la primera (Casa, si hay).
 *
 * Sin cuenta (ADR 0072) se puede navegar y armar el pedido: las direcciones quedan en el celular
 * y, al registrarse, pasan a la cuenta (`moveGuestAddressesToAccount`).
 */

export type SavedAddress = NonNullable<ReturnType<typeof useCustomerProfile>["data"]>["addresses"][number];

export interface AddressInput {
  label: AddressLabel;
  name: string | null;
  line: string;
  notes: string | null;
  location: LatLng | null;
}

const KEY = "pedilo.deliveryAddressId";
const GUEST_KEY = "pedilo.guestAddresses";

interface DeliveryAddressContext {
  addresses: SavedAddress[];
  /** Desde dónde pide ahora; null si todavía no guardó ninguna. */
  selected: SavedAddress | null;
  select: (id: string) => void;
  ready: boolean;
  /** Sin cuenta registrada: las direcciones viven en el celular. */
  guest: boolean;
  /** Reemplaza las direcciones del celular (sin cuenta). */
  setGuestAddresses: (next: SavedAddress[]) => Promise<void>;
}

const Ctx = createContext<DeliveryAddressContext | null>(null);

export function DeliveryAddressProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const profile = useCustomerProfile(status === "signedIn");
  const registered = status === "signedIn" && Boolean(profile.data);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guestAddresses, setGuestState] = useState<SavedAddress[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void Promise.all([
      kv.get(KEY).then(setSelectedId),
      kv.get(GUEST_KEY).then((raw) => setGuestState(raw ? (JSON.parse(raw) as SavedAddress[]) : [])),
    ])
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  const select = useCallback((id: string) => {
    setSelectedId(id);
    void kv.set(KEY, id).catch(() => undefined);
  }, []);

  const setGuestAddresses = useCallback(async (next: SavedAddress[]) => {
    setGuestState(next);
    await kv.set(GUEST_KEY, JSON.stringify(next)).catch(() => undefined);
  }, []);

  const value = useMemo<DeliveryAddressContext>(() => {
    const addresses = registered ? (profile.data?.addresses ?? []) : guestAddresses;
    return {
      addresses,
      selected: addresses.find((a) => a.id === selectedId) ?? addresses[0] ?? null,
      select,
      ready: loaded && (status !== "signedIn" || !profile.isPending),
      guest: !registered,
      setGuestAddresses,
    };
  }, [registered, profile.data, profile.isPending, guestAddresses, selectedId, select, loaded, status, setGuestAddresses]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDeliveryAddress(): DeliveryAddressContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useDeliveryAddress fuera de DeliveryAddressProvider");
  return ctx;
}

const toBody = (a: AddressInput) => ({
  label: a.label,
  name: a.label === "OTHER" ? a.name?.trim() || null : null,
  line: a.line.trim(),
  notes: a.notes?.trim() || null,
  location: a.location,
});

const newGuestId = () => `guest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Alta, edición y baja de direcciones. Con cuenta van a la API y refrescan el perfil (que las
 * trae); sin cuenta se guardan en el celular. Las pantallas las usan igual en los dos casos.
 */
export function useAddressMutations() {
  const queryClient = useQueryClient();
  const { guest, addresses, setGuestAddresses } = useDeliveryAddress();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["customer", "me"] });
  return {
    add: useMutation({
      mutationFn: async (a: AddressInput): Promise<SavedAddress> => {
        if (!guest) return unwrap(api.POST("/v1/customer/me/addresses", { body: toBody(a) }));
        const created: SavedAddress = { id: newGuestId(), ...toBody(a) };
        await setGuestAddresses([...addresses, created]);
        return created;
      },
      onSuccess: () => (guest ? undefined : refresh()),
    }),
    update: useMutation({
      mutationFn: async ({ id, ...a }: AddressInput & { id: string }) => {
        if (!guest) return unwrap(api.PUT("/v1/customer/me/addresses/{addressId}", { params: { path: { addressId: id } }, body: toBody(a) }));
        await setGuestAddresses(addresses.map((x) => (x.id === id ? { id, ...toBody(a) } : x)));
        return null;
      },
      onSuccess: () => (guest ? undefined : refresh()),
    }),
    remove: useMutation({
      mutationFn: async (id: string) => {
        if (!guest) return unwrap(api.DELETE("/v1/customer/me/addresses/{addressId}", { params: { path: { addressId: id } } }));
        await setGuestAddresses(addresses.filter((x) => x.id !== id));
        return null;
      },
      onSuccess: () => (guest ? undefined : refresh()),
    }),
  };
}

/**
 * Al registrarse (ADR 0072): las direcciones que cargó sin cuenta pasan a la cuenta, en el mismo
 * orden, y la que estaba elegida sigue elegida. Las que la cuenta ya tiene (misma etiqueta de Casa
 * o Trabajo) no se duplican. Devuelve el id nuevo de la elegida, si había.
 */
export async function moveGuestAddressesToAccount(
  guestAddresses: SavedAddress[],
  selectedId: string | null,
  existing: SavedAddress[],
): Promise<string | null> {
  const taken = new Set(existing.filter((a) => a.label !== "OTHER").map((a) => a.label));
  let selectedNew: string | null = null;
  for (const a of guestAddresses) {
    if (a.label !== "OTHER" && taken.has(a.label)) continue;
    const created = await unwrap(api.POST("/v1/customer/me/addresses", { body: toBody(a) }));
    if (a.label !== "OTHER") taken.add(a.label);
    if (a.id === selectedId) selectedNew = created.id;
  }
  return selectedNew;
}
