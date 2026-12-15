/**
 * Qué hacer con la ubicación del repartidor mientras tiene un envío (ADR 0022, ADR 0078).
 * - `ask`: falta el permiso: la app explica para qué es y recién ahí abre el cartel del sistema.
 * - `background`: comparte también con la pantalla apagada, con un servicio visible que arranca con
 *   la app abierta. Alcanza el permiso «mientras se usa la app»; nunca se pide «todo el tiempo».
 * - `foreground`: solo con la app abierta (Expo Go).
 */
export type CourierLocationStep = "ask" | "denied" | "gpsOff" | "background" | "foreground";

export function courierLocationStep(s: {
  granted: boolean;
  canAskAgain: boolean;
  servicesEnabled: boolean;
  backgroundSupported: boolean;
}): CourierLocationStep {
  if (!s.granted) return s.canAskAgain ? "ask" : "denied";
  if (!s.servicesEnabled) return "gpsOff";
  return s.backgroundSupported ? "background" : "foreground";
}
