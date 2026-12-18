/** Últimos pedidos abiertos en este navegador, para la búsqueda rápida vacía. */
export type RecentOrder = { id: string; code: string; merchant: string; customer: string };

const KEY = "pedilo.admin.recentOrders";
const MAX = 5;

export function readRecentOrders(): RecentOrder[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? (list as RecentOrder[]).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function rememberOrder(order: RecentOrder) {
  try {
    const rest = readRecentOrders().filter((o) => o.id !== order.id);
    localStorage.setItem(KEY, JSON.stringify([order, ...rest].slice(0, MAX)));
  } catch {
    // Sin almacenamiento (modo privado): no pasa nada.
  }
}
