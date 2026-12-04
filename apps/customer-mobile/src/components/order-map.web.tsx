import type { LatLng } from "@pedilo/domain";

import type { CourierLocation } from "@/lib/courier-location";

/**
 * En web no hay mapa nativo (`react-native-maps` no corre en navegador): el seguimiento se muestra
 * sin mapa y, con el repartidor en camino, con un link a Google Maps (lo pone la pantalla).
 */
export function OrderMap(_props: {
  store: LatLng | null;
  home: LatLng | null;
  courier: CourierLocation | null;
  courierName: string | null;
  bottomInset?: number;
}) {
  return null;
}
