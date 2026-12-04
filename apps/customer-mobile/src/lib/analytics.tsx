import type { AnalyticsEventName, AnalyticsEvents } from "@pedilo/domain";
import { useSegments } from "expo-router";
import { PostHog, PostHogProvider } from "posthog-react-native";
import { type ReactNode, useEffect } from "react";

/**
 * Analítica de producto de la app del cliente (backlog 19.2, ADR 0062).
 *
 * - Sin `EXPO_PUBLIC_POSTHOG_KEY` no se manda nada (desarrollo, Expo Go sin configurar).
 * - Se identifica solo por el id de usuario. Nunca nombre, teléfono, email ni dirección.
 * - Pantallas por ruta (`merchant/[slug]`), no por URL: agrupa sin mandar ids sueltos.
 * - Sin grabación de sesiones ni captura de toques: eso es 19.14, aparte.
 * - «No compartir datos de uso» (19.7) apaga el envío acá y, por la API, los eventos del servidor.
 */
const KEY = process.env.EXPO_PUBLIC_POSTHOG_KEY;
const HOST = process.env.EXPO_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com";

const client: PostHog | null = KEY
  ? new PostHog(KEY, { host: HOST, captureAppLifecycleEvents: true, enableSessionReplay: false, flushAt: 20 })
  : null;
void client?.register({ app: "customer" });

/** Manda un evento del plan (packages/domain/src/analytics.ts): uno fuera de la lista no compila. */
export function track<E extends AnalyticsEventName>(event: E, properties: AnalyticsEvents[E]): void {
  client?.capture(event, properties);
}

/** Después de entrar y completar el perfil: une los eventos a la cuenta y respeta su preferencia. */
export function identifyCustomer(userId: string, optOut: boolean): void {
  if (!client) return;
  if (optOut) {
    void client.optOut();
    return;
  }
  void client.optIn().then(() => client.identify(userId));
}

/** Al salir: lo que siga ya no se une a la cuenta anterior. */
export function resetAnalytics(): void {
  client?.reset();
}

export function setAnalyticsOptOut(optOut: boolean): void {
  if (!client) return;
  void (optOut ? client.optOut() : client.optIn());
}

/** La ciudad elegida va en todos los eventos: el embudo se corta por ciudad. */
export function setAnalyticsCity(cityId: string | null): void {
  if (!client) return;
  void (cityId ? client.register({ city_id: cityId }) : client.unregister("city_id"));
}

/** Pantallas por ruta de expo-router (`(tabs)/index`, `merchant/[slug]`). */
function ScreenTracker() {
  const segments = useSegments();
  const screen = segments.join("/") || "index";
  useEffect(() => {
    void client?.screen(screen);
  }, [screen]);
  return null;
}

export function AnalyticsProvider({ children }: { children: ReactNode }) {
  if (!client) return <>{children}</>;
  return (
    // Las pantallas las manda ScreenTracker (expo-router no usa el contenedor que espera el SDK).
    <PostHogProvider client={client} autocapture={{ captureScreens: false, captureTouches: false }}>
      <ScreenTracker />
      {children}
    </PostHogProvider>
  );
}
