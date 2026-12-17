/**
 * Si ya se está calculando lo mismo, espera ese resultado en vez de volver a consultar la base. No es
 * una caché: apenas termina, el próximo pedido calcula de nuevo. `scope` separa una base de otra.
 * Quien recibe el resultado no lo puede modificar, porque lo comparte con otros.
 */
export function shareInFlight<Scope extends object, T>(): (scope: Scope, key: string, run: () => Promise<T>) => Promise<T> {
  const scopes = new WeakMap<Scope, Map<string, Promise<T>>>();
  return (scope, key, run) => {
    let running = scopes.get(scope);
    if (!running) scopes.set(scope, (running = new Map()));
    const current = running.get(key);
    if (current) return current;
    const promise = run().finally(() => running.delete(key));
    running.set(key, promise);
    return promise;
  };
}
