import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

import { Loading } from "@/components/ui";

import { kv } from "./storage";

/**
 * Tu perfil y tus envíos en curso, guardados en el teléfono (ADR 0082): si la app se cierra y no hay
 * señal, la dirección y el teléfono del cliente siguen a mano. Se reescribe con cada respuesta, así
 * que al terminar los envíos no queda ninguna dirección, y se borra al cerrar sesión.
 */
const KEY = "pedilo.courier.saved";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const KEYS = { me: ["courier", "me"], active: ["courier", "deliveries", "active"] } as const satisfies Record<string, QueryKey>;

interface Saved {
  userId: string;
  entries: Partial<Record<keyof typeof KEYS, { at: number; data: unknown }>>;
}

async function read(userId: string): Promise<Saved["entries"]> {
  try {
    const saved = JSON.parse((await kv.get(KEY)) ?? "null") as Saved | null;
    if (saved?.userId !== userId) return {};
    return Object.fromEntries(Object.entries(saved.entries).filter(([, e]) => e && Date.now() - e.at < MAX_AGE_MS));
  } catch {
    return {};
  }
}

export const clearSavedData = () => kv.remove(KEY).catch(() => undefined);

/** Espera a tener lo guardado antes de mostrar las pantallas, y después lo mantiene al día. */
export function SavedData({ userId, children }: { userId: string; children: ReactNode }) {
  const queryClient = useQueryClient();
  const [readyFor, setReadyFor] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let unsubscribe = () => {};
    void (async () => {
      const entries = await read(userId);
      if (stopped) return;
      for (const name of Object.keys(KEYS) as (keyof typeof KEYS)[]) {
        const e = entries[name];
        if (e && queryClient.getQueryData(KEYS[name]) === undefined) queryClient.setQueryData(KEYS[name], e.data, { updatedAt: e.at });
      }
      unsubscribe = queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        const name = (Object.keys(KEYS) as (keyof typeof KEYS)[]).find((k) => JSON.stringify(KEYS[k]) === JSON.stringify(event.query.queryKey));
        if (!name) return;
        entries[name] = { at: event.query.state.dataUpdatedAt, data: event.query.state.data };
        void kv.set(KEY, JSON.stringify({ userId, entries } satisfies Saved)).catch(() => undefined);
      });
      setReadyFor(userId);
    })();
    return () => {
      stopped = true;
      unsubscribe();
    };
  }, [queryClient, userId]);

  return readyFor === userId ? children : <Loading />;
}
