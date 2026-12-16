/**
 * Memoria corta del servidor para lo que se pide en cada pantalla y casi no cambia (ADR 0080).
 * Vive en cada instancia: es para no repetir consultas, nunca para guardar algo.
 */
export interface Memory<T> {
  get(key: string, load: () => Promise<T>): Promise<T>;
  size(): number;
}

/** `keep` dice qué respuestas vale la pena guardar; sin él, todas. Los errores nunca se guardan. */
export function createMemory<T>(ttlMs: number, keep: (value: T) => boolean = () => true): Memory<T> {
  const entries = new Map<string, { value: T; until: number }>();
  return {
    async get(key, load) {
      const hit = entries.get(key);
      if (hit && hit.until >= Date.now()) return hit.value;
      const value = await load();
      const now = Date.now();
      for (const [k, e] of entries) if (e.until < now) entries.delete(k);
      if (keep(value)) entries.set(key, { value, until: now + ttlMs });
      return value;
    },
    size: () => entries.size,
  };
}
