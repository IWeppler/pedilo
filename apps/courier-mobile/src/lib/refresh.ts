import { useCallback, useState } from "react";

/**
 * Deslizar para actualizar. El círculo aparece solo cuando lo pide la persona: con las consultas
 * automáticas (cada 8 o 15 s) se prendía y movía la pantalla sin que nadie la tocara (ADR 0083).
 */
export function usePullToRefresh(refresh: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refresh()
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  }, [refresh]);
  return { refreshing, onRefresh };
}
