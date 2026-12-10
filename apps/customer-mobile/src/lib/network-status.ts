let offline = false;
const listeners = new Set<() => void>();

export function getOfflineStatus() {
  return offline;
}

export function subscribeNetworkStatus(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setOfflineStatus(value: boolean) {
  if (offline === value) return;
  offline = value;
  listeners.forEach((listener) => listener());
}
